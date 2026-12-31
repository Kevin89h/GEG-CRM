// Actualise le classeur de normalisation du catalogue à partir de la base (lecture seule, historique complet, deux sociétés).
// Usage : node scripts/catalogue/actualiser_export.cjs <classeur rempli.xlsx> <dev|prod> <sortie.xlsx>
// Lit les fiches par pages, contrôle les totaux par count(*), reporte les décisions GEG par société + identifiant complet,
// signale les fiches nouvelles, modifiées, disparues. Aucune écriture en base : transaction « read only ».
const fs = require("fs"), os = require("os"), path = require("path")
const [, , ancien, base, sortie] = process.argv
const REF = { dev: "cpgufjndoiffskxvojzt", prod: "asdzjdbsoccsploeiuuw" }[base]
if (!ancien || !REF || !sortie) { console.error("Usage : node actualiser_export.cjs <classeur.xlsx> <dev|prod> <sortie.xlsx>"); process.exit(2) }
if (path.resolve(ancien) === path.resolve(sortie)) { console.error("La sortie doit être un autre fichier : le classeur rempli n'est jamais écrasé."); process.exit(2) }
const Excel = require(process.env.EXCELJS || "exceljs")
const cle = fs.readFileSync(path.join(os.homedir(), ".geg-crm", base + ".token"), "utf8").replace(/^\uFEFF/, "").trim()
const PAGE = 200, SOC = { geg_guinee: "GEG Guinée", geg_singapore: "GEG Singapour" }, TYPES = { storable: "Marchandise", consumable: "Consommable", service: "Service", discount: "Remise" }
async function lire(sql) {
  const r = await fetch(`https://api.supabase.com/v1/projects/${REF}/database/query`, { method: "POST", headers: { Authorization: "Bearer " + cle, "Content-Type": "application/json" }, body: JSON.stringify({ query: `begin transaction read only; ${sql}; commit;` }) })
  const t = await r.text()
  if (r.status === 401 || r.status === 403) throw new Error(`Accès refusé par la base « ${base} » (${r.status}) : clé à renouveler. Aucun export produit.`)
  if (!r.ok) throw new Error(r.status + " " + t.slice(0, 300))
  return JSON.parse(t)
}
const n = v => String(v ?? "").replace(/\s+/g, " ").trim()
async function main() {
  const fiches = [], totaux = {}
  for (const s of Object.keys(SOC)) {
    // to_jsonb : les colonnes que la production n'a pas encore donnent une case vide au lieu d'une erreur
    const usages = t => `(select count(*) from ${s}.${t} x where x.product_id = p.id)`
    for (let apres = ""; ;) {
      const [{ j }] = await lire(`select coalesce(json_agg(z), '[]') j from (select p.id::text id, p.product_code code, p.name nom, p.brand marque, p.product_type type, p.is_active actif, to_jsonb(p)->>'grade' grade,
        coalesce(p.packaging, u.name) cond, c.name cat, to_jsonb(p)->>'merged_into' fusion, p.created_at::text cree,
        coalesce((select sum(l.quantity) from ${s}.stock_levels l where l.product_id = p.id), 0)::float stock,
        (${["sales_order_lines", "invoice_lines", "delivery_note_lines", "purchase_order_lines", "stock_moves"].map(usages).join(" + ")})::int usages
        from ${s}.products p left join ${s}.units u on u.id = p.unit_id left join ${s}.product_categories c on c.id = p.category_id
        where p.id::text > '${apres}' order by p.id::text limit ${PAGE}) z`)
      for (const f of j) fiches.push({ s, ...f })
      if (j.length < PAGE) break
      apres = j[j.length - 1].id
    }
    const [t] = await lire(`select count(*)::int n, min(created_at)::text du, max(created_at)::text au from ${s}.products`)
    const lues = fiches.filter(f => f.s === s).length
    if (lues !== t.n) throw new Error(`${SOC[s]} : ${lues} fiches lues pour ${t.n} en base. Export arrêté, à relancer.`)
    totaux[s] = t
  }
  const W = new Excel.Workbook(); await W.xlsx.readFile(ancien)
  const table = nom => { const w = W.getWorksheet(nom); if (!w) throw new Error("Feuille absente : " + nom); const h = w.getRow(1).values.map(n); return [w, l => { const i = h.indexOf(l); if (i < 0) throw new Error(`Colonne « ${l} » absente de « ${nom} »`); return i }] }
  const txt = c => n(c.value && typeof c.value === "object" ? c.value.richText?.map(x => x.text).join("") ?? c.value.result ?? "" : c.value)
  const avant = new Map(), lireFeuille = (nom, dec) => {
    const [w, col] = table(nom), L = ["Société", "Code PRD", "Statut", dec ? "Nom actuel" : "Nom", "Identifiant complet en base", ...(dec ? ["Type actuel", "Marque actuelle", "Catégorie actuelle", "Conditionnement actuel", "Décision GEG", "Valeur corrigée", "Commentaire"] : [])].map(l => [l, col(l)])
    w.eachRow((r, i) => { if (i === 1) return; const o = Object.fromEntries(L.map(([l, c]) => [l, txt(r.getCell(c))])); if (!o["Identifiant complet en base"]) return; const k = o["Société"] + "|" + o["Identifiant complet en base"]; if (avant.has(k)) throw new Error("Identifiant en double : " + k); avant.set(k, { ...o, test: !dec }) })
  }
  lireFeuille("Propositions", true); lireFeuille("Données de test", false)
  const vues = new Set(), lignes = fiches.map(f => {
    const k = SOC[f.s] + "|" + f.id, a = avant.get(k); vues.add(k)
    const o = { soc: SOC[f.s], code: f.code || "Aucun", nom: n(f.nom), type: TYPES[f.type] || n(f.type), marque: n(f.marque), cat: n(f.cat), grade: n(f.grade), cond: n(f.cond), statut: f.actif ? "Active" : "Désactivée", stock: f.stock, usages: f.usages, id: f.id }
    const dif = []
    if (a) for (const [l, v, x] of [["nom", o.nom, a["Nom actuel"] ?? a.Nom], ["statut", o.statut, a.Statut], ...(a.test ? [] : [["type", o.type, a["Type actuel"]], ["marque", o.marque, a["Marque actuelle"]], ["catégorie", o.cat, a["Catégorie actuelle"]], ["conditionnement", o.cond, a["Conditionnement actuel"]]])]) if (n(v) !== n(x)) dif.push(`${l} : « ${n(x) || "vide"} » devenu « ${n(v) || "vide"} »`)
    const dec = a?.["Décision GEG"] || ""
    return { ...o, etat: f.fusion ? "Fusionnée" : !a ? "Nouvelle" : dif.length ? "Modifiée" : "Inchangée", dif: dif.join(" ; "), dec, cor: a?.["Valeur corrigée"] || "", com: a?.Commentaire || "", revoir: f.fusion ? "Non, fiche fusionnée" : !a ? "Oui, fiche nouvelle" : dec && dif.length ? "Oui, fiche modifiée depuis la décision" : !dec && !a.test ? "Oui, sans décision" : "Non" }
  })
  const perdues = [...avant].filter(([k]) => !vues.has(k)).map(([, a]) => ({ soc: a["Société"], code: a["Code PRD"], nom: a["Nom actuel"] ?? a.Nom, dec: a["Décision GEG"] || "", com: a.Commentaire || "", id: a["Identifiant complet en base"] }))
  const S = new Excel.Workbook(), feuille = (nom, cols, rows) => { const w = S.addWorksheet(nom, { views: [{ state: "frozen", ySplit: 1 }] }); w.columns = cols.map(([key, header, width]) => ({ key, header, width })); w.addRows(rows); w.getRow(1).font = { bold: true }; w.eachRow(r => r.eachCell({ includeEmpty: true }, c => { c.alignment = { wrapText: true, vertical: "top" } })); w.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: cols.length } } }
  const nb = e => lignes.filter(l => l.etat === e).length
  const resume = [["Base lue", base === "prod" ? "Production, lecture seule" : "Base du site de test, lecture seule"], ["Date de lecture", new Date().toLocaleString("fr-FR")], ...Object.entries(totaux).map(([s, t]) => [SOC[s], `${t.n} fiches en base, ${t.n} lues, créées du ${t.du.slice(0, 10)} au ${t.au.slice(0, 10)}`]), ["Exclusions", "Aucune : fiches désactivées, fusionnées et de test comprises"], ["Fiches du classeur précédent", avant.size], ...["Inchangée", "Modifiée", "Nouvelle", "Fusionnée"].map(e => ["Fiches : " + e.toLowerCase(), nb(e)]), ["Fiches absentes de la base", perdues.length], ["Décisions reportées", lignes.filter(l => l.dec).length], ["Décisions à revoir (fiche modifiée depuis)", lignes.filter(l => /modifiée/.test(l.revoir)).length]]
  feuille("Lisez-moi", [["a", "Contrôle", 42], ["b", "Résultat", 80]], resume.map(([a, b]) => ({ a, b })))
  feuille("Fiches à jour", [["soc", "Société", 14], ["code", "Code PRD", 12], ["etat", "État", 12], ["revoir", "À revoir par GEG", 26], ["dif", "Ce qui a changé", 44], ["nom", "Nom actuel", 38], ["type", "Type", 13], ["marque", "Marque", 14], ["cat", "Catégorie", 16], ["grade", "Grade", 14], ["cond", "Conditionnement", 18], ["statut", "Statut", 11], ["stock", "Stock", 9], ["usages", "Nombre d'usages", 10], ["dec", "Décision GEG", 16], ["cor", "Valeur corrigée", 24], ["com", "Commentaire", 30], ["id", "Identifiant complet en base", 38]], lignes)
  feuille("Fiches absentes", [["soc", "Société", 14], ["code", "Code PRD", 12], ["nom", "Nom", 40], ["dec", "Décision GEG", 16], ["com", "Commentaire", 30], ["id", "Identifiant complet en base", 38]], perdues)
  await S.xlsx.writeFile(sortie); for (const [a, b] of resume) console.log(a + " : " + b)
}
main().catch(e => { console.error(e.message); process.exit(1) })
