// Verrou contractuel des commandes fournisseurs (migration 20261223120000) et calcul du parcours 1 de recette.
import { newDb, seed, expectRefus, expectOk, report, results, val, one, dispo, S, U } from './lib.mjs'
const db = await newDb()
const ids = await seed(db)
await db.exec('begin')
const near = (a, b) => Math.abs(Number(a) - b) < 0.01
await db.query(`update public.companies set currency = 'GNF' where schema_name in ('geg_guinee', 'geg_singapore')`)
const order = async (s, n, p, q, price, fees = []) => {
  const po = await val(db, `insert into ${s}.purchase_orders (number, supplier_name, status, currency, order_date) values ($1, 'F', 'draft', 'GNF', current_date) returning id`, [n])
  const l = await val(db, `insert into ${s}.purchase_order_lines (order_id, product_id, description, quantity, fob_unit_price, position) values ($1, $2, 'x', $3, $4, 0) returning id`, [po, p, q, price])
  for (const [t, a] of fees) await db.query(`insert into ${s}.purchase_costs (order_id, type, label, amount, currency) values ($1, $2, $2, $3, 'GNF')`, [po, t, a])
  return { po, l }
}
const rec = (s, o, n, q, wh) => [`select ${s}.achat_receptionner($1, $2, $3::jsonb, $4)`, [o.po, n, JSON.stringify([{ order_line_id: o.l, quantity: q, unit_price: 0, warehouse_id: wh }]), U.manager]]
const st = (s, o, v) => db.query(`update ${s}.purchase_orders set status = $2 where id = $1`, [o.po, v])

for (const s of ['geg_guinee', 'geg_singapore']) {
  const g = ids[s], t = s === S ? 'Guinée' : 'Singapour'
  const a = await order(s, 'PO-V1', g.pA, 10, 200000, [['transport_maritime', 300000], ['douane', 150000], ['transport_routier', 50000], ['assurance', 100000]])
  await expectOk(db, `${t} : brouillon, quantité modifiable`, `update ${s}.purchase_order_lines set quantity = 10 where id = $1`, [a.l])
  await expectRefus(db, `${t} : brouillon, réception refusée`, ...rec(s, a, 'BR/0', 1, g.whA))
  report(`${t} : un brouillon n'est pas un achat à recevoir`, Number((await one(db, `select * from ${s}.stock_disponibilite where product_id = $1`, [g.pA])).achats_a_recevoir) === 0)
  await st(s, a, 'ordered')
  report(`${t} : commande validée = 10 à recevoir`, Number((await one(db, `select * from ${s}.stock_disponibilite where product_id = $1`, [g.pA])).achats_a_recevoir) === 10)
  await expectRefus(db, `${t} : quantité verrouillée après validation`, `update ${s}.purchase_order_lines set quantity = 77 where id = $1`, [a.l], 'validée')
  await expectRefus(db, `${t} : prix verrouillé`, `update ${s}.purchase_order_lines set fob_unit_price = 1 where id = $1`, [a.l], 'validée')
  await expectRefus(db, `${t} : produit non détachable`, `update ${s}.purchase_order_lines set product_id = null where id = $1`, [a.l], 'validée')
  await expectRefus(db, `${t} : ajout de ligne refusé`, `insert into ${s}.purchase_order_lines (order_id, product_id, description, quantity, fob_unit_price, position) values ($1, $2, 'y', 1, 1, 1)`, [a.po, g.pB], 'validée')
  await expectRefus(db, `${t} : suppression de ligne refusée`, `delete from ${s}.purchase_order_lines where id = $1`, [a.l], 'validée')
  for (const [k, v] of [['supplier_name', 'Autre'], ['currency', 'USD'], ['terms_conditions', 'x'], ['global_discount_pct', 5]]) await expectRefus(db, `${t} : ${k} verrouillé`, `update ${s}.purchase_orders set ${k} = $2 where id = $1`, [a.po, v], 'validée')
  await expectOk(db, `${t} : arrivée prévue modifiable (logistique)`, `update ${s}.purchase_orders set expected_date = current_date + 9 where id = $1`, [a.po])
  await expectOk(db, `${t} : retour au brouillon sans dépendance`, `update ${s}.purchase_orders set status = 'draft' where id = $1`, [a.po])
  await st(s, a, 'ordered')
  const inv = await val(db, `insert into ${s}.supplier_invoices (number, supplier_name, currency, total_ht, tax_amount, total_ttc, status, purchase_order_id, invoice_date) values ('FF-V1', 'F', 'GNF', 1, 0, 1, 'pending', $1, current_date) returning id`, [a.po])
  await expectRefus(db, `${t} : retour au brouillon refusé avec facture`, `update ${s}.purchase_orders set status = 'draft' where id = $1`, [a.po], 'facture')
  await expectRefus(db, `${t} : annulation refusée avec facture`, `update ${s}.purchase_orders set status = 'cancelled' where id = $1`, [a.po], 'facture')
  await db.query(`update ${s}.supplier_invoices set status = 'cancelled' where id = $1`, [inv])
  const iso = await val(db, `insert into ${s}.warehouses (name, is_active, kind, parent_id) values ('Isolé', true, 'isolated', $1) returning id`, [g.whA])
  await expectRefus(db, `${t} : réception en isolement refusée`, ...rec(s, a, 'BR/I', 1, iso), 'isolement|dépôt|emplacement')
  await expectRefus(db, `${t} : 11 reçus pour 10 refusé`, ...rec(s, a, 'BR/X', 11, g.whA))
  await expectOk(db, `${t} : réception directe et complète, sans transit`, ...rec(s, a, 'BR/1', 10, g.whA))
  report(`${t} : statut Réceptionnée`, await val(db, `select status from ${s}.purchase_orders where id = $1`, [a.po]) === 'received')
  let v = await one(db, `select * from ${s}.stock_valuation where product_id = $1`, [g.pA])
  report(`${t} : CUMP 250 000 (assurance exclue)`, near(v.unit_cost, 250000), String(v.unit_cost))
  await expectRefus(db, `${t} : seconde réception refusée`, ...rec(s, a, 'BR/1b', 1, g.whA))
  await expectRefus(db, `${t} : retour au brouillon refusé après réception`, `update ${s}.purchase_orders set status = 'draft' where id = $1`, [a.po])
  const b = await order(s, 'PO-V2', g.pA, 10, 310000)
  await st(s, b, 'ordered')
  await expectOk(db, `${t} : réception partielle 4`, ...rec(s, b, 'BR/2', 4, g.whA))
  v = await one(db, `select * from ${s}.stock_valuation where product_id = $1`, [g.pA])
  report(`${t} : CUMP 267 142,86 après 4`, near(v.unit_cost, 3740000 / 14), String(v.unit_cost))
  await expectRefus(db, `${t} : numéro de BR en double refusé`, ...rec(s, b, 'BR/2', 1, g.whA))
  await expectRefus(db, `${t} : 7 reçus pour 6 restants refusé`, ...rec(s, b, 'BR/3', 7, g.whB))
  await expectOk(db, `${t} : solde 6 dans un autre dépôt`, ...rec(s, b, 'BR/3', 6, g.whB))
  v = await one(db, `select * from ${s}.stock_valuation where product_id = $1`, [g.pA])
  report(`${t} : CUMP 280 000, quantité 20, valeur 5 600 000`, near(v.unit_cost, 280000) && Number(v.quantity) === 20, JSON.stringify(v))
  const d = await one(db, `select * from ${s}.stock_disponibilite where product_id = $1`, [g.pA])
  report(`${t} : physique 20, à recevoir 0, disponibilité commerciale 20 (jamais 40)`, Number(d.physique) === 20 && Number(d.achats_a_recevoir) === 0 && Number(d.disponibilite_commerciale) === 20, JSON.stringify(d))
  const c = await order(s, 'PO-V3', g.pB, 5, 10, [['douane', 5]])
  await st(s, c, 'cancelled')
  await expectRefus(db, `${t} : commande annulée non rouverte`, `update ${s}.purchase_orders set status = 'draft' where id = $1`, [c.po], 'annulée')
  await expectRefus(db, `${t} : frais d'une commande annulée figés`, `delete from ${s}.purchase_costs where order_id = $1`, [c.po], 'annulée')
  await db.query(`update ${s}.purchase_orders set costs_final = true where id = $1`, [b.po])
  await expectRefus(db, `${t} : coûts définitifs, ajout de frais refusé`, `insert into ${s}.purchase_costs (order_id, type, label, amount, currency) values ($1, 'douane', 'x', 1, 'GNF')`, [b.po], 'définitifs')
}
// REC-065 / REC-074: no cost readable through a user session, whatever the role; quantities stay readable
const can = (rel, col) => val(db, `select has_column_privilege('authenticated', $1, $2, 'SELECT')`, [rel, col])
for (const s of ['geg_guinee', 'geg_singapore']) {
  for (const [tb, c] of [['purchase_order_lines', 'fob_unit_price'], ['purchase_reception_lines', 'cost_unit'], ['purchase_reception_lines', 'unit_price'], ['purchase_costs', 'amount'], ['purchase_orders', 'freight_cost']]) report(`${s} : ${tb}.${c} illisible par un accès direct`, await can(`${s}.${tb}`, c) === false)
  for (const [tb, c] of [['purchase_order_lines', 'quantity'], ['purchase_reception_lines', 'invoice_line_id'], ['purchase_orders', 'number']]) report(`${s} : ${tb}.${c} reste lisible`, await can(`${s}.${tb}`, c) === true)
}
const ko = results.filter(r => !r.ok)
console.log(`\n${results.length - ko.length}/${results.length} contrôles réussis`)
process.exit(ko.length ? 1 : 0)
