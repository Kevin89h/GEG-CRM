// Décisions GEG du 29/12/2026 (migration 20261229120000) : coûts définitifs, mouvements exceptionnels, fiches produits,
// régime fiscal, confidentialité, catégories.
import fs from 'node:fs'
import { openSnapshot } from './q.mjs'
import { MIGRATIONS, seed, categorieDefaut, expectRefus, expectOk, report, results, val, one, stockAt, U } from './lib.mjs'

const NEW = MIGRATIONS.find(f => f.includes('20261229120000'))
const db = await openSnapshot(MIGRATIONS.filter(f => f < NEW))
const cat = {}
for (const s of ['geg_guinee', 'geg_singapore']) {
  cat[s] = {}
  for (const n of ['Graisse', 'Graisses', 'Lubrifiant', 'Lubrifiants', 'Lubrifiant moteur']) cat[s][n] = await val(db, `insert into ${s}.product_categories (name) values ($1) returning id`, [n])
}
const ids = await seed(db)
for (const s of Object.keys(cat)) await db.query(`update ${s}.products set category_id = case product_code when 'PRD-T001' then $1::uuid when 'PRD-T002' then $2::uuid else $3::uuid end`, [cat[s].Graisse, cat[s].Lubrifiant, cat[s]['Lubrifiant moteur']])
const before = {}
for (const s of Object.keys(cat)) before[s] = Number(await val(db, `select count(*) from ${s}.products`))
for (const f of MIGRATIONS.filter(f => f >= NEW)) await db.exec(fs.readFileSync(f, 'utf8'))
await db.exec('begin')
await categorieDefaut(db)
await db.query(`update public.companies set currency = 'GNF' where schema_name in ('geg_guinee', 'geg_singapore')`)
const near = (a, b) => Math.abs(Number(a) - b) < 0.01
const J = JSON.stringify

for (const s of ['geg_guinee', 'geg_singapore']) {
  const g = ids[s], t = s === 'geg_guinee' ? 'Guinée' : 'Singapour', c = cat[s]
  // 8. catégories
  
  report(`${t} : Graisse et Lubrifiant rattachées au pluriel, « Lubrifiant moteur » intacte`, (await val(db, `select string_agg(product_code || ':' || c.name, ',' order by product_code) from ${s}.products p join ${s}.product_categories c on c.id = p.category_id`)) === 'PRD-T001:Graisses,PRD-T002:Lubrifiants,PRD-T003:Lubrifiant moteur')
  report(`${t} : aucune fiche ni catégorie supprimée, fusion tracée`, Number(await val(db, `select count(*) from ${s}.products`)) === before[s] && (await one(db, `select merged_into, merged_products from ${s}.product_categories where id = $1`, [c.Graisse])).merged_into === c.Graisses)

  // 6. régime fiscal
  const order = async (n, p, q, price, fees = [], cur = 'GNF') => {
    const po = await val(db, `insert into ${s}.purchase_orders (number, supplier_name, status, currency, order_date) values ($1, 'F', 'draft', $2, current_date) returning id`, [n, cur])
    const l = await val(db, `insert into ${s}.purchase_order_lines (order_id, product_id, description, quantity, fob_unit_price, position) values ($1, $2, 'x', $3, $4, 0) returning id`, [po, p, q, price])
    const f = []
    for (const [ty, a] of fees) f.push(await val(db, `insert into ${s}.purchase_costs (order_id, type, label, amount, currency) values ($1, $2, $2, $3, 'GNF') returning id`, [po, ty, a]))
    return { po, l, f }
  }
  const valider = (o, extra = `, tax_regime = 'sans_taxe', tax_justification = 'Import exonéré, attestation 12'`) => [`update ${s}.purchase_orders set status = 'ordered' ${extra} where id = $1`, [o.po]]
  const rec = (o, n, q, wh) => [`select ${s}.achat_receptionner($1, $2, $3::jsonb, $4)`, [o.po, n, J([{ order_line_id: o.l, quantity: q, unit_price: 0, warehouse_id: wh }]), U.manager]]
  const a = await order('PO-D1', g.pA, 10, 200000, [['transport_maritime', 300000], ['douane', 200000]])
  report(`${t} : aucun paramètre fiscal inventé à la livraison`, Number(await val(db, `select count(*) from ${s}.purchase_tax_params`)) === 0)
  await expectRefus(db, `${t} : validation sans régime refusée`, ...valider(a, ''), 'Régime fiscal obligatoire')
  await expectRefus(db, `${t} : exonération sans justification refusée`, ...valider(a, `, tax_regime = 'sans_taxe'`), 'justification')
  await expectRefus(db, `${t} : régime taxé sans paramètre confirmé refusé`, ...valider(a, `, tax_regime = 'recuperable', tax_rate = 18`), 'confirmé par le comptable')
  const pRec = await val(db, `insert into ${s}.purchase_tax_params (label, nature, rate, confirmed_by, confirmed_on, source, created_by) values ('TEST', 'recuperable', 18, 'TEST', current_date, 'TEST', '${U.admin}') returning id`)
  const pNon = await val(db, `insert into ${s}.purchase_tax_params (label, nature, rate, in_stock_cost, confirmed_by, confirmed_on, source, created_by) values ('TEST', 'non_recuperable', 10, true, 'TEST', current_date, 'TEST', '${U.superadmin}') returning id`)
  await expectRefus(db, `${t} : TVA récupérable jamais dans le coût du stock`, `insert into ${s}.purchase_tax_params (label, nature, rate, in_stock_cost, confirmed_by, confirmed_on, source, created_by) values ('x', 'recuperable', 18, true, 'x', current_date, 'x', '${U.admin}')`, [], 'check')
  await expectRefus(db, `${t} : taux d'un paramètre non modifiable`, `update ${s}.purchase_tax_params set rate = 5 where id = $1`, [pRec], 'ne se modifie pas')
  await expectRefus(db, `${t} : paramètre d'une autre nature refusé`, ...valider(a, `, tax_regime = 'recuperable', tax_param_id = '${pNon}'`), 'confirmé')
  await expectOk(db, `${t} : validation sans taxe justifiée`, ...valider(a))
  await expectRefus(db, `${t} : régime figé après validation`, `update ${s}.purchase_orders set tax_justification = 'autre' where id = $1`, [a.po], 'régime fiscal')
  const nr = await order('PO-D2', g.pB, 10, 1000)
  await expectOk(db, `${t} : validation avec taxe non récupérable`, ...valider(nr, `, tax_regime = 'non_recuperable', tax_param_id = '${pNon}', tax_rate = 99`))
  report(`${t} : le taux vient du paramètre, jamais de la saisie`, Number(await val(db, `select tax_rate from ${s}.purchase_orders where id = $1`, [nr.po])) === 10)
  await expectOk(db, `${t} : réception`, ...rec(nr, 'BR/D2', 10, g.whA))
  report(`${t} : taxe non récupérable dans le coût (1 100)`, near(await val(db, `select unit_cost from ${s}.stock_valuation where product_id = $1`, [g.pB]), 1100))
  const rcp = await order('PO-D3', g.pB, 10, 1100)
  await expectOk(db, `${t} : validation avec TVA récupérable`, ...valider(rcp, `, tax_regime = 'recuperable', tax_param_id = '${pRec}'`))
  await expectOk(db, `${t} : réception`, ...rec(rcp, 'BR/D3', 10, g.whA))
  report(`${t} : TVA récupérable hors du coût (reste 1 100)`, near(await val(db, `select unit_cost from ${s}.stock_valuation where product_id = $1`, [g.pB]), 1100))
  await expectOk(db, `${t} : paramètre désactivable`, `update ${s}.purchase_tax_params set is_active = false, closed_by = '${U.admin}' where id = $1`, [pRec])
  const old = await order('PO-D4', g.pB, 1, 1)
  await db.query(`alter table ${s}.purchase_orders disable trigger achats_verrou_commande`); await db.query(`update ${s}.purchase_orders set status = 'ordered' where id = $1`, [old.po]); await db.query(`alter table ${s}.purchase_orders enable trigger achats_verrou_commande`)
  await expectOk(db, `${t} : commande ancienne validée sans régime, complétée une fois`, `update ${s}.purchase_orders set tax_regime = 'sans_taxe', tax_justification = 'x' where id = $1`, [old.po])
  await expectRefus(db, `${t} : puis figée`, `update ${s}.purchase_orders set tax_regime = null where id = $1`, [old.po], 'régime fiscal')

  // 2. coûts définitifs : 10 reçus à 250 000 en deux réceptions (6 + 4), 7 sortis, 3 détenus
  const fin = (o, costs, goods, note = 'Factures définitives', partial = false, preview = false, u = U.admin) => [`select ${s}.achats_finaliser_couts($1, $2::jsonb, $3::jsonb, $4, $5, $6, $7) r`, [o.po, J(costs), goods && J(goods), u, note, partial, preview]]
  await expectRefus(db, `${t} : rien reçu, finalisation refusée`, ...fin(a, [], null), 'après la réception')
  await expectOk(db, `${t} : réception 1`, ...rec(a, 'BR/D1', 6, g.whA))
  await expectRefus(db, `${t} : réception partielle, confirmation exigée`, ...fin(a, [], null), 'reste 4')
  await expectOk(db, `${t} : réception 2`, ...rec(a, 'BR/D1b', 4, g.whA))
  // sortie exceptionnelle de 7 (décision 4)
  const mex = async (dir, q, files = [{ path: 'x', name: 'constat.pdf' }], p = g.pA) => {
    const m = await val(db, `insert into ${s}.stock_exceptional_moves (direction, warehouse_id, reason, attachments, created_by, no_process) values ($1, $2, 'Remise à un organisme', $3::jsonb, $4, true) returning id`, [dir, g.whA, J(files), U.manager])
    await db.query(`insert into ${s}.stock_exceptional_move_lines (move_id, product_id, quantity) values ($1, $2, $3)`, [m, p, q]); return m
  }
  const sansPiece = await mex('out', 1, [])
  await expectRefus(db, `${t} : mouvement exceptionnel sans justificatif refusé`, `select ${s}.exceptionnel_valider($1, $2)`, [sansPiece, U.admin], 'Justificatif obligatoire')
  const m1 = await mex('out', 7)
  report(`${t} : brouillon sans effet sur le stock`, await stockAt(db, s, g.pA, g.whA) === 10)
  await expectRefus(db, `${t} : validation par un Manager refusée`, `select ${s}.exceptionnel_valider($1, $2)`, [m1, U.manager], 'Admin')
  await expectRefus(db, `${t} : validation par un Commercial refusée`, `select ${s}.exceptionnel_valider($1, $2)`, [m1, U.commercial], 'Admin')
  await expectOk(db, `${t} : validation par un Admin`, `select ${s}.exceptionnel_valider($1, $2)`, [m1, U.admin])
  const mv = await one(db, `select number, status from ${s}.stock_exceptional_moves where id = $1`, [m1])
  report(`${t} : référence générée ${mv.number}, stock 3`, /^MEX\/\d{4}\/00001$/.test(mv.number) && await stockAt(db, s, g.pA, g.whA) === 3)
  report(`${t} : mouvement et document rattachés à la référence`, Number(await val(db, `select count(*) from ${s}.stock_moves m join ${s}.stock_documents d on d.source_id = m.doc_id and d.number = m.reference where m.doc_type = 'exceptional' and m.reference = $1 and d.doc_type = 'MEX'`, [mv.number])) === 1)
  await expectRefus(db, `${t} : double validation refusée`, `select ${s}.exceptionnel_valider($1, $2)`, [m1, U.admin], 'plus en attente')
  await expectRefus(db, `${t} : document validé non modifiable`, `update ${s}.stock_exceptional_moves set reason = 'y' where id = $1`, [m1], 'plus modifiable')
  await expectRefus(db, `${t} : lignes validées non modifiables`, `update ${s}.stock_exceptional_move_lines set quantity = 1 where move_id = $1`, [m1], 'modifiables')
  await expectRefus(db, `${t} : mouvement de stock non modifiable`, `update ${s}.stock_moves set quantity = 1 where doc_id = $1`, [m1], 'ni modifiable')
  await expectRefus(db, `${t} : mouvement de stock non supprimable`, `delete from ${s}.stock_moves where doc_id = $1`, [m1], 'ni modifiable')
  const m2 = await mex('out', 50)
  await expectRefus(db, `${t} : sortie supérieure au stock refusée`, `select ${s}.exceptionnel_valider($1, $2)`, [m2, U.admin], 'insuffisant')
  await expectRefus(db, `${t} : refus sans motif refusé`, `select ${s}.exceptionnel_refuser($1, $2, '')`, [m2, U.admin], 'motif du refus')
  await expectOk(db, `${t} : refus motivé, gardé en trace`, `select ${s}.exceptionnel_refuser($1, $2, 'Quantité fausse')`, [m2, U.superadmin])
  await expectRefus(db, `${t} : mouvement refusé non modifiable`, `update ${s}.stock_exceptional_moves set status = 'brouillon' where id = $1`, [m2], 'Mouvement refusé')
  report(`${t} : ancienne saisie directe fermée au serveur`, await val(db, `select has_function_privilege('service_role', '${s}.stock_appliquer(text,uuid,uuid,uuid,numeric,uuid,text,text)', 'execute')`) === false)

  // finalisation : fret 300 000 → 400 000, marchandises 2 000 000 → 2 100 000, donc 250 000 → 270 000 par unité
  const outCost = await val(db, `select unit_cost from ${s}.stock_moves where doc_id = $1`, [m1])
  const costs = [{ id: a.f[0], amount: 400000, invoice_ref: 'FRET-9' }, { id: a.f[1], amount: 200000, invoice_ref: 'DOU-1' }], goods = { amount: 2100000, invoice_ref: 'FF-77' }
  await expectRefus(db, `${t} : finalisation par un Manager refusée`, ...fin(a, costs, goods, 'x', false, false, U.manager), 'Admin')
  await expectRefus(db, `${t} : finalisation sans justificatif refusée`, ...fin(a, costs, goods, ''), 'justificatif')
  const snap = () => val(db, `select md5(string_agg(x, '|')) from (select 'c' || pc::text x from ${s}.purchase_costs pc where order_id = '${a.po}' union all select 'v' || v::text from ${s}.stock_valuation v union all select 'r' || r::text from ${s}.purchase_reception_lines r union all select 'h' || count(*)::text from ${s}.stock_cost_history order by 1) z`)
  const s0 = await snap()
  const pv = (await expectOk(db, `${t} : aperçu`, ...fin(a, costs, goods, null, false, true)))?.[0].r
  report(`${t} : aperçu sans aucune écriture`, await snap() === s0 && Number(await val(db, `select count(*) from ${s}.purchase_cost_closures`)) === 0)
  report(`${t} : aperçu : 3 détenus (+60 000), 7 déjà sortis (+140 000)`, near(pv.gap_held, 60000) && near(pv.gap_out, 140000) && pv.lines.reduce((x, l) => x + Number(l.held), 0) === 3, J({ h: pv.gap_held, o: pv.gap_out }))
  const r = (await expectOk(db, `${t} : finalisation`, ...fin(a, costs, goods)))?.[0].r
  report(`${t} : résultat identique à l'aperçu`, J(r) === J(pv))
  const v = await one(db, `select * from ${s}.stock_valuation where product_id = $1`, [g.pA])
  report(`${t} : CUMP du stock détenu 270 000, quantité 3 inchangée`, near(v.unit_cost, 270000) && Number(v.quantity) === 3, J(v))
  report(`${t} : coût des sorties passées non réécrit (250 000)`, near(await val(db, `select unit_cost from ${s}.stock_moves where doc_id = $1`, [m1]), 250000) && near(outCost, 250000))
  report(`${t} : anciennes valeurs conservées (montant provisoire, coût initial)`, near(await val(db, `select amount_provisional from ${s}.purchase_costs where id = $1`, [a.f[0]]), 300000) && Number(await val(db, `select count(*) from ${s}.purchase_reception_lines rl join ${s}.purchase_receptions p on p.id = rl.reception_id where p.order_id = $1 and cost_unit_initial = 250000 and round(cost_unit) = 270000 and not cost_provisional`, [a.po])) === 2)
  const cl = await one(db, `select * from ${s}.purchase_cost_closures where order_id = $1`, [a.po])
  report(`${t} : clôture tracée, part revendue « à confirmer »`, cl.closed_by === U.admin && cl.gap_out_status === 'a_confirmer_comptable' && near(cl.gap_out, 140000))
  await expectRefus(db, `${t} : seconde finalisation refusée`, ...fin(a, costs, goods), 'déjà définitifs')
  const e = await order('PO-D5', g.pA, 2, 100, [])
  await expectOk(db, `${t} : validation`, ...valider(e)); await expectOk(db, `${t} : réception partielle 1`, ...rec(e, 'BR/D5', 1, g.whA))
  await expectOk(db, `${t} : finalisation avant réception complète, confirmée`, ...fin(e, [], null, 'x', true))
  await expectOk(db, `${t} : réception du solde`, ...rec(e, 'BR/D5b', 1, g.whA))
  report(`${t} : solde reçu au coût définitif`, await val(db, `select cost_provisional from ${s}.purchase_reception_lines rl join ${s}.purchase_receptions p on p.id = rl.reception_id where p.number = 'BR/D5b'`) === false)
  // entrée exceptionnelle : pas de coût inventé
  const m3 = await mex('in', 2)
  await expectOk(db, `${t} : entrée exceptionnelle validée`, `select ${s}.exceptionnel_valider($1, $2)`, [m3, U.admin])
  report(`${t} : entrée sans coût inventé, compteur suivant`, (await one(db, `select unit_cost, reference from ${s}.stock_moves where doc_id = $1`, [m3])).unit_cost === null && (await val(db, `select number from ${s}.stock_exceptional_moves where id = $1`, [m3])).endsWith('00002'))

  // 5. fiches produits
  await expectRefus(db, `${t} : suppression d'une fiche utilisée refusée`, `delete from ${s}.products where id = $1`, [g.pA], 'déjà été utilisée')
  await expectRefus(db, `${t} : désactivation avec stock refusée`, `update ${s}.products set is_active = false where id = $1`, [g.pA], 'Désactivation impossible.*stock')
  const neuf = await val(db, `insert into ${s}.products (name, product_type, is_active, unit_id) values ('Jamais utilisé', 'storable', true, (select id from ${s}.units where name = 'Fût 200 L')) returning id`)
  const cite = await val(db, `insert into ${s}.products (name, product_type, is_active, unit_id) values ('Cité par un brouillon', 'storable', true, (select id from ${s}.units where name = 'Fût 200 L')) returning id`)
  const d = await order('PO-D6', cite, 1, 1)
  await expectRefus(db, `${t} : fiche d'un brouillon non supprimable`, `delete from ${s}.products where id = $1`, [cite], 'déjà été utilisée')
  await expectRefus(db, `${t} : fiche d'un brouillon non désactivable`, `update ${s}.products set is_active = false where id = $1`, [cite], 'brouillon')
  await db.query(`update ${s}.purchase_orders set status = 'cancelled' where id = $1`, [d.po])
  await expectOk(db, `${t} : désactivable une fois l'opération close`, `update ${s}.products set is_active = false where id = $1`, [cite])
  await expectOk(db, `${t} : réactivable`, `update ${s}.products set is_active = true where id = $1`, [cite])
  await expectOk(db, `${t} : fiche jamais utilisée supprimable`, `delete from ${s}.products where id = $1`, [neuf])
}
// 1. confidentialité
for (const s of ['geg_guinee', 'geg_singapore']) {
  for (const tb of ['supplier_invoices', 'supplier_invoice_lines', 'supplier_payments', 'supplier_invoice_totals', 'purchase_order_events', 'purchase_landed_costs', 'purchase_cost_closures', 'purchase_tax_params']) {
    if (await val(db, `select to_regclass('${s}.${tb}')`)) report(`${s}.${tb} illisible par un accès direct`, await val(db, `select has_any_column_privilege('authenticated', '${s}.${tb}', 'SELECT') or has_any_column_privilege('anon', '${s}.${tb}', 'SELECT')`) === false)
  }
  const can = (tb, c) => val(db, `select has_column_privilege('authenticated', '${s}.${tb}', $1, 'SELECT')`, [c])
  report(`${s} : coût d'un mouvement fermé, quantité lisible`, await can('stock_moves', 'unit_cost') === false && await can('stock_moves', 'quantity') === true)
  report(`${s} : quantités commandées et reçues lisibles, prix fermés`, await can('purchase_order_lines', 'quantity') && await can('purchase_reception_lines', 'quantity') && !await can('purchase_order_lines', 'fob_unit_price') && !await can('purchase_reception_lines', 'cost_unit_initial') && !await can('purchase_orders', 'tax_rate'))
}
report('Droits sur les factures fournisseurs non accordables à un Commercial', Number(await val(db, `select count(*) from public.permission_catalog where key ~ '^(factures|paiements)_fournisseurs' and grantable_to_sales_rep`)) === 0)
const ko = results.filter(r => !r.ok)
console.log(`\n${results.length - ko.length}/${results.length} contrôles réussis`)
process.exit(ko.length ? 1 : 0)
