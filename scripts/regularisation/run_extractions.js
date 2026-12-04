// D-B: runs the READ-ONLY extractions of extractions.js on every company schema and writes the pre-filled
// regularisation workbook. Usage: node scripts/regularisation/run_extractions.js <prod|dev> [outDir]
// The Supabase access token is read from %USERPROFILE%\.geg-crm\<env>.token (never printed, never written elsewhere).
const fs = require('fs')
const path = require('path')
const os = require('os')
const { Q, SCHEMAS } = require('./extractions')

const ENV = process.argv[2] || 'prod'
const OUT = process.argv[3] || path.join(os.homedir(), 'Downloads')
const PROJECT = { prod: 'asdzjdbsoccsploeiuuw', dev: 'cpgufjndoiffskxvojzt' }[ENV]
if (!PROJECT) throw new Error('Environnement inconnu : ' + ENV)
const TOKEN = fs.readFileSync(path.join(os.homedir(), '.geg-crm', ENV + '.token'), 'utf8').trim()
const ExcelJS = require(path.join(process.env.TEMP, 'xlmods', 'node_modules', 'exceljs'))

async function sql(query) {
  // Read-only guard: every statement is executed inside a READ ONLY transaction
  const body = JSON.stringify({ query: `begin transaction read only; ${query}; ` })
  for (let attempt = 1; attempt <= 3; attempt++) {
    const r = await fetch(`https://api.supabase.com/v1/projects/${PROJECT}/database/query`, {
      method: 'POST', headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' }, body,
    })
    const txt = await r.text()
    if (r.ok) return JSON.parse(txt)
    if (attempt === 3 || r.status === 401 || r.status === 400) throw new Error(`${r.status} ${txt.slice(0, 400)}`)
    await new Promise(res => setTimeout(res, 2000 * attempt))
  }
}

async function schemaExists(s) {
  const r = await sql(`select count(*)::int n from information_schema.tables where table_schema = '${s}' and table_name = 'stock_levels'`)
  return r[0].n > 0
}

const SHEETS = [
  ['volumes', '0. Volumes', 'Volumes totaux sans filtre (contrôle d\'exhaustivité)', []],
  ['periode', '0. Période', 'Période réellement couverte par société', []],
  ['produits', '1. Produits', 'Toutes les références : stock par dépôt, achats non reçus, facturé non livré, disponible M4 (négatif = bloqué)', ['Stock physique compté', 'Commentaire']],
  ['lignes_non_livrees', '2. Lignes non livrées', 'Lignes de factures émises avec un reste à livrer. Une facture payée ne prouve PAS la livraison.', ['Marchandise partie ? (Non / Oui avant l\'inventaire / Oui après l\'inventaire / Partiellement)', 'Quantité partie', 'Date et dépôt réels', 'Justificatif (BL signé, bon de sortie…)', 'Commentaire']],
  ['doubles_sorties', '3. Doubles sorties', 'Factures livrées à la fois depuis le devis et depuis la facture (S-02)', ['Quantité réellement partie', 'Commentaire']],
  ['bl_brouillons', '4. BL brouillons', 'BL jamais confirmés', ['Décision (confirmer si la marchandise part maintenant / annuler)', 'Commentaire']],
  ['bl_livres_sans_mouvement', '5. BL sans sortie', 'BL livrés sans mouvement de stock retrouvé', ['Marchandise partie ?', 'Commentaire']],
  ['factures_brouillons', '6. Factures brouillons', 'Factures en brouillon', ['Décision (émettre / annuler / revoir)', 'Commentaire']],
  ['lignes_libres', '7. Lignes libres', 'Lignes facturables sans fiche (R1) : à rattacher à une fiche', ['Fiche à rattacher (code PRD)', 'Commentaire']],
  ['stocks_anormaux', '8. Stocks anormaux', 'Prestations avec stock, stocks négatifs, dépôts inactifs, écarts stock / mouvements', ['Stock physique compté', 'Commentaire']],
  ['mouvements_manuels', '9. Mouvements manuels', 'Inventaires et mouvements manuels, dans l\'ordre chronologique', ['Justification', 'Commentaire']],
  ['achats', '10. Achats', 'Commandes ouvertes et incohérences de réception', ['Décision', 'Commentaire']],
  ['doublons_produits', '11. Doublons produits', 'Fiches au nom identique une fois normalisé', ['Fiche à conserver', 'Commentaire']],
  ['unites', '12. Unités', 'Lignes dans une unité différente de celle de la fiche', ['Quantité dans l\'unité de la fiche', 'Commentaire']],
  ['doublons_documents', '13. Doublons factures', 'Factures similaires (critères AR-11) sur tout l\'historique', ['Doublon réel ? (Oui / Non, commande répétée)', 'Commentaire']],
  ['depots', '14. Dépôts', 'Dépôts de chaque société (vérification de Kankan, AR-17)', ['Commentaire']],
  ['ajustements_sens_inconnu', '15. Ajustements sens inconnu', 'Anciens ajustements sans sens enregistré : JAMAIS comptés comme des entrées (D-B). Les équipes indiquent le sens réel ou l\x27annulation.', ['Sens réel (Entrée / Sortie / Correction déjà couverte par un inventaire / Inconnu)', 'Justification', 'Commentaire']],
]

;(async () => {
  const schemas = []
  for (const s of SCHEMAS) if (await schemaExists(s)) schemas.push(s)
  const wb = new ExcelJS.Workbook()
  const readme = wb.addWorksheet('Lisez-moi')
  const stamp = new Date().toISOString().slice(0, 16).replace('T', ' ')
  ;[
    [`Régularisation historique exhaustive du stock (D-B) — base ${ENV === 'prod' ? 'de PRODUCTION' : 'Dev'}, extraction du ${stamp} UTC`],
    [`Sociétés analysées : ${schemas.join(', ')}. Lecture seule, tout l'historique, aucune donnée modifiée.`],
    ['Règles : aucun BL, mouvement ou ajustement fictif. Une facture payée ne prouve pas une livraison. Chaque correction est validée avant exécution.'],
    ['Une marchandise partie AVANT un inventaire a déjà été retirée du stock par cet inventaire : elle ne doit pas être « livrée » dans le CRM (registre des anomalies).'],
    ['Colonnes jaunes : à remplir par les équipes. Colonnes bleues : données du CRM.'],
  ].forEach((r, i) => { const row = readme.addRow(r); if (i === 0) row.font = { bold: true, size: 13 } })
  readme.getColumn(1).width = 150
  const summary = []
  for (const [key, title, intro, ask] of SHEETS) {
    let rows = []
    for (const s of schemas) {
      try { rows = rows.concat(await sql(Q[key](s))) } catch (e) { rows.push({ societe: s, ERREUR: String(e.message).slice(0, 300) }) }
    }
    summary.push([title, rows.length])
    const ws = wb.addWorksheet(title.slice(0, 31), { views: [{ state: 'frozen', ySplit: 2 }] })
    ws.getCell('A1').value = intro; ws.getCell('A1').font = { italic: true }
    const cols = rows.length ? Object.keys(rows.reduce((a, r) => Object.assign(a, r), {})) : ['(aucune ligne)']
    const head = ws.getRow(2); head.values = [...cols, ...ask]
    head.eachCell((c, i) => {
      c.font = { bold: true, color: { argb: 'FFFFFFFF' } }
      c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: i > cols.length ? 'FFBF8F00' : 'FF1F4E78' } }
      c.alignment = { wrapText: true, vertical: 'top' }
    })
    rows.forEach(r => {
      const row = ws.addRow([...cols.map(c => r[c] ?? ''), ...ask.map(() => '')])
      for (let i = cols.length + 1; i <= cols.length + ask.length; i++) row.getCell(i).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFF2CC' } }
    })
    cols.concat(ask).forEach((_, i) => { ws.getColumn(i + 1).width = 18 })
    ws.autoFilter = { from: { row: 2, column: 1 }, to: { row: 2, column: cols.length + ask.length } }
  }
  readme.addRow([]); readme.addRow(['Lignes par onglet :']).font = { bold: true }
  summary.forEach(([t, n]) => readme.addRow([`${t} : ${n}`]))
  const file = path.join(OUT, `REGULARISATION_HISTORIQUE_STOCK_${ENV.toUpperCase()}_${stamp.slice(0, 10)}.xlsx`)
  await wb.xlsx.writeFile(file)
  console.log(JSON.stringify({ file, schemas, summary }, null, 1))
})().catch(e => { console.error(e.message); process.exit(1) })
