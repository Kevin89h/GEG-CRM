// Tests of migration 3/3 (AR-11 duplicates, AR-14 thresholds, AR-12/AR-15 reminders, STK-11 stock card, AR-16) on the local Dev copy.
import { newDb, seed, S, U, one, val, expectRefus, expectOk, report, results, stockIn, quote, invoice } from './lib.mjs'

const db = await newDb()
const ids = await seed(db)
const g = ids[S]
await db.exec('begin')
const num = Number

await stockIn(db, S, g.pA, g.whA, 100)
await stockIn(db, S, g.pB, g.whA, 100)

// ------------------------------------------------------------------------------------------------ AR-11 doublons
const q1 = await quote(db, S, g, [[g.pA, 2]])
await expectOk(db, 'AR-11 premier devis (client 1, produit A) accepté', `update ${S}.sales_orders set status = 'confirmed' where id = $1`, [q1.id])
const q2 = await quote(db, S, g, [[g.pA, 3]])
await expectRefus(db, 'AR-11 critère Kevin : même client + même produit < 5 jours → seconde validation exigée',
  `update ${S}.sales_orders set status = 'confirmed' where id = $1`, [q2.id], 'Doublon possible')
const sim = await val(db, `select ${S}.doublons_detecter('devis', $1)`, [q2.id])
report('AR-11 documents semblables affichés avec le critère', sim.length === 1 && sim[0].criteres.includes('produit_5_jours'), JSON.stringify(sim))
await expectOk(db, 'AR-11 alerte tracée', `select ${S}.doublon_signaler('devis', $1, $2)`, [q2.id, U.commercial])
report('AR-11 Admins et Super admins notifiés', num(await val(db, `select count(distinct user_id) from public.notifications where type = 'doublon_a_valider'`)) === 3)
await expectRefus(db, 'AR-11 un Manager ne peut pas valider un doublon', `select ${S}.doublon_approuver('devis', $1, $2, 'ok')`, [q2.id, U.manager], 'Admin')
await expectRefus(db, 'AR-11 validation sans motif refusée', `select ${S}.doublon_approuver('devis', $1, $2, ' ')`, [q2.id, U.admin], 'pourquoi')
await expectOk(db, 'AR-11 seconde validation par un Admin', `select ${S}.doublon_approuver('devis', $1, $2, 'Deuxième chantier du client')`, [q2.id, U.admin])
await expectOk(db, 'AR-11 devis validé après approbation', `update ${S}.sales_orders set status = 'confirmed' where id = $1`, [q2.id])
const al = await one(db, `select * from ${S}.duplicate_alerts where doc_kind = 'devis' and doc_id = $1`, [q2.id])
report('AR-11 approbation tracée (qui, quand, pourquoi, documents semblables)', al.status === 'approuve' && al.approved_by === U.admin && !!al.approved_at && al.similaires.length === 1 && al.requested_by === U.commercial)
const q3 = await quote(db, S, g, [[g.pB, 1]], g.client2)
await expectOk(db, 'AR-11 autre client : pas d\'alerte', `update ${S}.sales_orders set status = 'confirmed' where id = $1`, [q3.id])
// facture issue d'un devis : pas d'alerte contre son propre devis ; deux factures partielles du même devis non plus
const fq1 = await invoice(db, S, g, [[g.pA, 1]], { orderId: q1.id, orderLines: q1.lids })
await expectOk(db, 'AR-11 transformation du devis en sa facture : pas d\'alerte', `update ${S}.invoices set status = 'sent' where id = $1`, [fq1.id])
const fq1b = await invoice(db, S, g, [[g.pA, 1]], { orderId: q1.id, orderLines: q1.lids })
await expectOk(db, 'AR-11 seconde facture partielle du même devis : pas d\'alerte', `update ${S}.invoices set status = 'sent' where id = $1`, [fq1b.id])
// critère du comptable : même client, même montant, même date (produit différent)
const f1 = await invoice(db, S, g, [[g.pB, 5]], { account: g.client2 })
await expectOk(db, 'Facture client 2 (5 B) émise', `update ${S}.invoices set status = 'sent' where id = $1`, [f1.id])
const f2 = await invoice(db, S, g, [[g.pA, 5]], { account: g.client2 })
await expectRefus(db, 'AR-11 critère comptable : même client + même montant + même date', `update ${S}.invoices set status = 'sent' where id = $1`, [f2.id], 'Doublon possible')
const sim2 = await val(db, `select ${S}.doublons_detecter('facture', $1)`, [f2.id])
report('AR-11 critère indiqué : montant et date', sim2.length === 1 && sim2[0].criteres.join() === 'montant_date', JSON.stringify(sim2[0]?.criteres))
const av = await val(db, `insert into ${S}.invoices (number, status, account_id, currency, credit_of, credit_kind) values ('AVR-AL-1', 'draft', $1, 'GNF', $2, 'commercial') returning id`, [g.client2, f1.id])
await db.query(`insert into ${S}.invoice_lines (invoice_id, product_id, description, quantity, unit_price, position, line_type) values ($1, $2, 'x', -5, 1000, 0, 'product')`, [av, g.pB])
await expectOk(db, 'AR-11 un avoir n\'est pas contrôlé comme doublon', `update ${S}.invoices set status = 'sent' where id = $1`, [av])

// ------------------------------------------------------------------------------------------------ AR-14 seuils
const pC = await val(db, `insert into ${S}.products (name, product_type, is_active, product_code, unit_id, packaging, packaging_status) values ('Graisse test C', 'storable', true, 'PRD-T004', $1, '200 L', 'valide') returning id`, [g.unit])
await stockIn(db, S, pC, g.whA, 20)
let a = await one(db, `select * from ${S}.stock_alertes_seuil where product_id = $1`, [pC])
report('AR-14 seuil par défaut 20 : alerte à 20 en stock (≤ seuil), avec réservé, disponible et en commande', a && num(a.seuil) === 20 && num(a.physique) === 20 && 'reserve' in a && 'en_commande' in a, JSON.stringify(a))
report('AR-14 pas d\'alerte au-dessus du seuil (100 A)', !(await one(db, `select 1 from ${S}.stock_alertes_seuil where product_id = $1`, [g.pA])))
report('AR-14 services exclus', !(await one(db, `select 1 from ${S}.stock_alertes_seuil where product_id = $1`, [g.pS])))
const pT = await val(db, `insert into ${S}.products (name, product_type, is_active, product_code, unit_id, packaging, packaging_status) values ('Négoce pur', 'storable', true, 'PRD-T005', $1, '200 L', 'valide') returning id`, [g.unit])
report("AR-14 négoce pur (jamais stocké) exclu tant qu'aucun seuil n'est saisi", !(await one(db, `select 1 from ${S}.stock_alertes_seuil where product_id = $1`, [pT])))
await db.query(`update ${S}.products set min_stock = 3 where id = $1`, [pT])
report("AR-14 négoce pur suivi dès qu'un seuil est saisi", !!(await one(db, `select 1 from ${S}.stock_alertes_seuil where product_id = $1`, [pT])))
await db.query(`update ${S}.products set min_stock = null where id = $1`, [pT])
const n1 = await val(db, `select ${S}.seuils_notifier()`)
const dest = await one(db, `select count(*) filter (where p.role = 'manager') m, count(*) filter (where p.role = 'sales_rep') c, count(*) n
  from public.notifications n join public.profiles p on p.id = n.user_id where n.type = 'stock_seuil'`)
report('AR-14 Managers et Admins notifiés, pas les Commerciaux', num(dest.m) === 1 && num(dest.c) === 0 && num(dest.n) === 4, JSON.stringify(dest))
report('AR-14 un seul récapitulatif par personne et par jour', num(await val(db, `select ${S}.seuils_notifier()`)) === 0, `1er passage ${n1}`)
await db.query(`update ${S}.products set min_stock = 5 where id = $1`, [pC])
report('AR-14 seuil personnalisé (5) : plus d\'alerte à 20', !(await one(db, `select 1 from ${S}.stock_alertes_seuil where product_id = $1`, [pC])))
await db.query(`update ${S}.products set min_stock = null, min_stock_alert = false where id = $1`, [pC])
report('AR-14 alerte désactivable par référence', !(await one(db, `select 1 from ${S}.stock_alertes_seuil where product_id = $1`, [pC])))

// ------------------------------------------------------------------------------------------------ AR-12 / AR-15 relances
const fd = await invoice(db, S, g, [[g.pB, 2]], { account: g.client })
await db.query(`update ${S}.invoices set status = 'sent' where id = $1`, [fd.id])
const prep = await one(db, `select ${S}.livraison_preparer($1, 'BL/AL/1', $2) r`, [fd.id, U.commercial])
const dn = prep.r.delivery_note_id ?? prep.r.id ?? prep.r.dn_id
const dl = await val(db, `select id from ${S}.delivery_note_lines where delivery_note_id = $1 and line_type <> 'comment'`, [dn])
await db.query(`update ${S}.delivery_notes set user_id = $2 where id = $1`, [dn, U.commercial])
await expectOk(db, 'AR-9 un Commercial peut livrer', `select ${S}.livraison_confirmer($1, $2::jsonb, $3)`, [dn, JSON.stringify([{ id: dl, quantity: 2, warehouse_id: g.whA }]), U.commercial])
report('AR-12 pas de relance avant J+1', num(await val(db, `select ${S}.justificatifs_relancer()`)) === 0)
await db.query(`update ${S}.stock_documents set proof_expected_from = now() - interval '26 hours' where doc_type = 'BL' and source_id = $1`, [dn])
const r1 = num(await val(db, `select ${S}.justificatifs_relancer()`))
const nr = await one(db, `select count(*) filter (where user_id = $1) resp, count(*) n from public.notifications where type = 'justificatif_manquant'`, [U.commercial])
report('AR-12 relance à J+1 : responsable, Admins et Super admins', r1 === 1 && num(nr.resp) === 1 && num(nr.n) === 4, JSON.stringify(nr))
report('AR-12 relance quotidienne, pas à chaque passage', num(await val(db, `select ${S}.justificatifs_relancer()`)) === 0)
await db.query(`update ${S}.stock_documents set last_reminder_at = now() - interval '25 hours' where doc_type = 'BL' and source_id = $1`, [dn])
report('AR-12 relance le jour suivant', num(await val(db, `select ${S}.justificatifs_relancer()`)) === 1)

// ------------------------------------------------------------------------------------------------ STK-11 fiche de stock
const fiche = (await db.query(`select * from ${S}.fiche_stock($1, $2, null, null)`, [g.pB, g.whA])).rows
const last = fiche[fiche.length - 1]
const lvl = num(await val(db, `select quantity from ${S}.stock_levels where product_id = $1 and warehouse_id = $2`, [g.pB, g.whA]))
report('STK-11 fiche de stock : solde progressif = stock du dépôt', num(last.solde) === lvl && fiche.length >= 2, `${fiche.length} lignes, solde ${last.solde}, stock ${lvl}`)
report('STK-11 chaque ligne porte sa pièce d\'origine', fiche.every(l => l.doc_type), fiche.map(l => l.doc_type).join(','))
const fper = (await db.query(`select * from ${S}.fiche_stock($1, $2, current_date + 1, null)`, [g.pB, g.whA])).rows
report('STK-11 fiche sur une période : report du solde d\'ouverture', fper.length === 1 && num(fper[0].solde) === lvl, JSON.stringify(fper[0]))

// ------------------------------------------------------------------------------------------------ D-B ajustements de sens inconnu (GEG 04/12)
// un ancien ajustement sans sens enregistré (antérieur au moteur) n'est jamais compté comme une entrée
const cumpAvant = await one(db, `select quantity, quantity_valued, unit_cost from ${S}.stock_valuation where product_id = $1`, [g.pB])
await db.query(`insert into ${S}.stock_moves (type, product_id, to_warehouse_id, quantity, reference, notes, direction) values ('adjustment', $1, $2, 7, 'ANCIEN-AJUST', 'Ajustement historique', null)`, [g.pB, g.whA])
const fx = (await db.query(`select * from ${S}.fiche_stock($1, $2, null, null)`, [g.pB, g.whA])).rows
const lx = fx.find(l => l.piece === 'ANCIEN-AJUST')
report('D-B ajustement de sens inconnu : ni entrée ni sortie dans la fiche de stock', lx && lx.entree === null && lx.sortie === null && num(lx.sens_inconnu) === 7, JSON.stringify(lx))
report('D-B ajustement de sens inconnu : solde progressif inchangé', num(fx[fx.length - 1].solde) === lvl, `solde ${fx[fx.length - 1].solde}, stock ${lvl}`)
const cumpApres = await one(db, `select quantity, quantity_valued, unit_cost from ${S}.stock_valuation where product_id = $1`, [g.pB])
report('D-B ajustement de sens inconnu : valorisation (CUMP) inchangée', JSON.stringify(cumpAvant) === JSON.stringify(cumpApres), JSON.stringify(cumpApres))
await db.exec(`alter table ${S}.stock_moves disable trigger stock_mouvements_figes; delete from ${S}.stock_moves where reference = 'ANCIEN-AJUST'; alter table ${S}.stock_moves enable trigger stock_mouvements_figes`)

// ------------------------------------------------------------------------------------------------ AR-16
await db.query(`insert into public.user_permission_overrides (user_id, company_id, permission_key, effect, reason) values ($1, '10000000-0000-0000-0000-000000000001', 'stock.valeur', 'grant', 'test')`, [U.commercial])
const perms = await val(db, `select public.effective_permissions($1, $2)`, [U.commercial, S])
report('AR-16 valeur du stock jamais accordée à un Commercial, même individuellement', !String(perms).includes('stock.valeur'), String(perms).slice(0, 80))

const ko = results.filter(r => !r.ok)
console.log(`\n${results.length - ko.length}/${results.length} OK`)
process.exit(ko.length ? 1 : 0)
