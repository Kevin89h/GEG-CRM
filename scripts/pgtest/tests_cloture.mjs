// Clôture du parcours 1 (migration 20261229180000) : CUMP avec plusieurs commandes, prestations, régime fiscal avant finalisation,
// mouvements exceptionnels, documents.
import { openSnapshot } from './q.mjs'
import { MIGRATIONS, seed, expectRefus, expectOk, report, results, val, one, U } from './lib.mjs'

const J = JSON.stringify, near = (a, b, e = 0.001) => a != null && Math.abs(Number(a) - b) < e
let seq = 0
/** Raccourcis sur une base : commandes sans taxe validées, réceptions, sorties, finalisation. */
function kit(db, s, g) {
  const order = async (rows, fees = [], regime = `'sans_taxe', 'Essai'`) => {
    const po = await val(db, `insert into ${s}.purchase_orders (number, supplier_name, status, currency, order_date) values ($1, 'F', 'draft', 'GNF', current_date) returning id`, ['PO-C' + ++seq])
    const l = []
    for (const [p, q, price] of rows) l.push(await val(db, `insert into ${s}.purchase_order_lines (order_id, product_id, description, quantity, fob_unit_price, position) values ($1, $2, 'x', $3, $4, 0) returning id`, [po, p, q, price]))
    const f = []
    for (const [ty, a] of fees) f.push(await val(db, `insert into ${s}.purchase_costs (order_id, type, label, amount, currency) values ($1, $2, $2, $3, 'GNF') returning id`, [po, ty, a]))
    if (!regime) await db.query(`alter table ${s}.purchase_orders disable trigger achats_verrou_commande`)
    await db.query(`update ${s}.purchase_orders set status = 'ordered' ${regime ? `, (tax_regime, tax_justification) = (${regime})` : ''} where id = $1`, [po])
    if (!regime) await db.query(`alter table ${s}.purchase_orders enable trigger achats_verrou_commande`)
    return { po, l, f }
  }
  const rec = async (o, i, q, wh = g.whA) => db.query(`select ${s}.achat_receptionner($1, $2, $3::jsonb, $4)`, [o.po, 'BR/C' + ++seq, J([{ order_line_id: o.l[i], quantity: q, unit_price: 0, warehouse_id: wh }]), U.manager])
  const move = async (type, p, q, wh = g.whA, doc = 'delivery') => {
    const cur = Number(await val(db, `select ${s}.stock_verrouiller($1, $2)`, [p, wh]))
    await db.query(`select ${s}.stock_fixer($1, $2, $3)`, [p, wh, cur + (type === 'in' ? q : -q)])
    await db.query(`insert into ${s}.stock_moves (type, product_id, ${type === 'in' ? 'to' : 'from'}_warehouse_id, quantity, reference, doc_type, direction, user_id) values ($1, $2, $3, $4, 'T', $5, $6, $7)`, [type, p, wh, q, doc, type === 'in' ? '+' : '-', U.admin])
  }
  const fin = async (o, amount, preview = false) => (await one(db, `select ${s}.achats_finaliser_couts($1, '[]'::jsonb, $2::jsonb, $3, 'Factures', true, $4) r`, [o.po, amount == null ? null : J({ amount }), U.admin, preview])).r
  const value = p => one(db, `select quantity::float q, quantity_valued::float qv, unit_cost::float c from ${s}.stock_valuation where product_id = $1`, [p])
  const prod = async (type = 'storable') => val(db, `insert into ${s}.products (name, product_type, is_active, product_code, unit_id) values ('P', $1, true, $2, (select id from ${s}.units where name = 'Fût 200 L')) returning id`, [type, 'PRD-C' + ++seq])
  return { order, rec, move, fin, value, prod }
}
const held = r => r.lines.reduce((x, l) => x + Number(l.held), 0)
const go = async migrations => {
  const db = await openSnapshot(migrations), ids = await seed(db)
  await db.exec('begin'); await db.query(`update public.companies set currency = 'GNF' where schema_name in ('geg_guinee', 'geg_singapore')`)
  return { db, ids }
}
/** 10 à 100 puis 10 à 200, 12 sortis : il reste 8. Factures définitives : 110 et 230. Juste : (1 100 + 2 300) / 20 = 170. */
const twoOrders = async (db, s, g, back = false) => {
  const k = kit(db, s, g), p = await k.prod(), a = await k.order([[p, 10, 100]]), b = await k.order([[p, 10, 200]])
  await k.rec(a, 0, 10, g.whA); await k.rec(b, 0, 10, g.whB); await k.move('out', p, 10, g.whA); await k.move('out', p, 2, g.whB)
  const mid = await k.value(p), r = []
  for (const [o, amount] of back ? [[b, 2300], [a, 1100]] : [[a, 1100], [b, 2300]]) r.push(await k.fin(o, amount))
  return { mid, r, end: await k.value(p), p, a, b, k }
}

const NEW = MIGRATIONS.find(f => f.includes('20261229180000'))
{
  const { db, ids } = await go(MIGRATIONS.filter(f => f < NEW)), x = await twoOrders(db, 'geg_guinee', ids.geg_guinee)
  report('Rappel, AVANT correction : deux commandes se partagent deux fois le même stock (16 unités attribuées pour 8), CUMP faux 190', held(x.r[0]) + held(x.r[1]) === 16 && near(x.end.c, 190), J(x.end))
}
const { db, ids } = await go(MIGRATIONS)
for (const s of ['geg_guinee', 'geg_singapore']) {
  const g = ids[s], t = s === 'geg_guinee' ? 'Guinée' : 'Singapour', k = kit(db, s, g)
  // ------------------------------------------------------------------------------------------ CUMP
  for (const back of [false, true]) {
    const x = await twoOrders(db, s, g, back), n = back ? 'B puis A' : 'A puis B'
    report(`${t} : deux commandes à 100 et 200, 12 sortis : CUMP 150 tous dépôts confondus`, near(x.mid.c, 150) && x.mid.q === 8)
    report(`${t} (${n}) : 4 unités attribuées à chaque commande, 8 au total`, near(held(x.r[0]), 4) && near(held(x.r[1]), 4))
    report(`${t} (${n}) : CUMP final 170, comme si les factures étaient connues dès la réception`, near(x.end.c, 170) && x.end.q === 8, J(x.end))
    report(`${t} (${n}) : écart des sorties noté (60 et 180), jamais comptabilisé`, near(x.r[0].gap_out + x.r[1].gap_out, 240) && Number(await val(db, `select count(*) from ${s}.stock_moves where product_id = $1 and type = 'out' and unit_cost <> 150`, [x.p])) === 0)
    report(`${t} (${n}) : quantités physiques distinctes de la répartition (Dépôt A 0, Dépôt B 8)`, J(x.r[0].physical[0].depots) === J([{ name: 'Dépôt B', quantity: 8 }]) && Number(x.r[0].physical[0].total) === 8, J(x.r[0].physical))
  }
  { // une commande épuisée avant l'arrivée de la suivante ne pèse plus rien
    const p = await k.prod(), a = await k.order([[p, 10, 100]]), b = await k.order([[p, 10, 200]])
    await k.rec(a, 0, 10); await k.move('out', p, 10); await k.rec(b, 0, 10)
    const r = await k.fin(a, 5000)
    report(`${t} : première commande déjà épuisée : aucun écart reporté sur la seconde`, held(r) === 0 && near(r.gap_out, 4000) && near((await k.value(p)).c, 200))
  }
  { // 6 + 4 reçus dans deux dépôts, 3 sortis du premier (cas PRD-00487)
    const p = await k.prod(), a = await k.order([[p, 10, 330000]])
    await k.rec(a, 0, 6, g.whA); await k.rec(a, 0, 4, g.whB); await k.move('out', p, 3, g.whA)
    const r = await k.fin(a, 3400000)
    report(`${t} : cas PRD-00487 : physique 3 et 4 ; répartition 4,2 et 2,8 ; valeur 2 380 000`, J(r.physical[0].depots.map(d => Number(d.quantity))) === '[3,4]' && r.lines.every(l => near(l.held, Number(l.quantity) * 0.7)) && near((await k.value(p)).c * 7, 2380000, 0.1), J(r.lines.map(l => l.held)))
  }
  { // retour client et retour fournisseur
    const p = await k.prod(), a = await k.order([[p, 10, 100]]), b = await k.order([[p, 10, 100]])
    await k.rec(a, 0, 10); await k.move('out', p, 10); await k.move('in', p, 2, g.whA, 'customer_return')
    report(`${t} : marchandise revenue d'un client, encore rattachée à sa commande`, near(held(await k.fin(a, 1100, true)), 2))
    await k.rec(b, 0, 10)
    const rl = await val(db, `select rl.id from ${s}.purchase_reception_lines rl join ${s}.purchase_receptions r on r.id = rl.reception_id where r.order_id = $1`, [b.po])
    const sr = await val(db, `insert into ${s}.supplier_returns (order_id, warehouse_id, reason, created_by) values ($1, $2, 'x', $3) returning id`, [b.po, g.whA, U.manager])
    await db.query(`insert into ${s}.supplier_return_lines (return_id, reception_line_id, product_id, quantity) values ($1, $2, $3, 4)`, [sr, rl, p])
    await db.query(`select ${s}.retour_fournisseur_valider($1, $2)`, [sr, U.admin])
    const ra = await k.fin(a, 1100, true), rb = await k.fin(b, 1100, true)
    report(`${t} : retour fournisseur prélevé sur la commande retournée (2 et 6 sur 8)`, near(held(ra), 2) && near(held(rb), 6) && near(rb.lines[0].out, 0) && near(rb.lines[0].returned, 4), J([held(ra), held(rb)]))
  }
  { // stock ancien sans coût : jamais valorisé par une commande qui n'y est pour rien
    const p = await k.prod(); await k.move('in', p, 30, g.whA, 'x')
    const a = await k.order([[p, 10, 100]]); await k.rec(a, 0, 10); await k.move('out', p, 20)
    const v = await k.value(p), r = await k.fin(a, 1100), w = await k.value(p)
    report(`${t} : ancien stock sans coût laissé sans coût`, near(v.qv, 5) && near(held(r), 5) && near(w.qv, 5) && near(w.c, 110), J({ v, w, h: held(r) }))
  }
  // propriété générale : 25 enchaînements tirés au sort, comparés à un calcul où les coûts définitifs sont connus d'avance
  let rnd = 7; const rand = n => (rnd = (rnd * 1103515245 + 12345) % 2147483648) % n
  let bad = 0
  for (let i = 0; i < 25; i++) {
    const p = await k.prod(), os = []; let Q = 0, V = 0
    for (let e = 0; e < 9; e++) {
      if (!Q || rand(2)) { const q = 1 + rand(20), c = 100 + rand(300), d = 100 + rand(300), o = await k.order([[p, q, c]]); await k.rec(o, 0, q, rand(2) ? g.whA : g.whB); os.push([o, q * d]); Q += q; V += q * d }
      else { const lv = (await db.query(`select warehouse_id w, quantity::float q from ${s}.stock_levels where product_id = $1 and quantity > 0`, [p])).rows, l = lv[rand(lv.length)], q = 1 + rand(l.q); await k.move('out', p, q, l.w); V -= V * q / Q; Q -= q }
    }
    os.sort(() => rand(3) - 1); let h = 0
    for (const [o, amount] of os) h += held(await k.fin(o, amount))
    const v = await k.value(p)
    if (v.q !== Q || !near(h, Q, 0.01) || (Q && !near(v.c, V / Q, 0.01))) { bad++; console.log(J({ i, v, Q, c: V / Q, h })) }
  }
  report(`${t} : 25 enchaînements au hasard de commandes et de sorties, finalisées dans le désordre : CUMP exact, part totale = stock`, bad === 0)
  // ------------------------------------------------------------------------------------------ prestations
  {
    const p = await k.prod(), sv = await k.prod('service'), a = await k.order([[p, 10, 140000], [sv, 1, 1000]], [['transport_maritime', 100000]])
    report(`${t} : prestation hors du coût, frais entièrement portés par la marchandise (150 000)`, near((await val(db, `select ${s}.cout_approche($1, current_date)`, [a.l[0]])).company, 150000) && (await val(db, `select ${s}.cout_approche($1, current_date)`, [a.l[1]])).company === null)
    await k.rec(a, 0, 10); await k.rec(a, 1, 1)
    report(`${t} : prestation reçue : ni stock, ni mouvement, ni valeur`, Number(await val(db, `select (select count(*) from ${s}.stock_moves where product_id = $1) + (select count(*) from ${s}.stock_levels where product_id = $1) + (select count(*) from ${s}.stock_valuation where product_id = $1)`, [sv])) === 0)
    const r = await k.fin(a, 1400000), v = await k.value(p)
    report(`${t} : finalisation sans la prestation : valeur 1 500 000, une seule ligne`, r.lines.length === 1 && near(r.goods_ordered, 1400000) && near(v.c * v.q, 1500000), J(v))
    const only = await k.order([[sv, 1, 1000]]); await k.rec(only, 0, 1)
    await expectRefus(db, `${t} : commande de prestation seule : rien à finaliser`, `select ${s}.achats_finaliser_couts($1, null, null, $2, 'x')`, [only.po, U.admin], 'Aucune marchandise reçue')
  }
  // ------------------------------------------------------------------------------------------ régime fiscal
  {
    const p = await k.prod(), old = await k.order([[p, 1, 100]], [], null); await k.rec(old, 0, 1)
    for (const pv of [true, false]) await expectRefus(db, `${t} : ancienne commande sans régime : ${pv ? 'aperçu' : 'finalisation'} refusé(e)`, `select ${s}.achats_finaliser_couts($1, null, null, $2, 'x', false, $3)`, [old.po, U.admin, pv], 'Régime fiscal obligatoire')
    await expectOk(db, `${t} : régime complété après réception`, `update ${s}.purchase_orders set tax_regime = 'sans_taxe', tax_justification = 'x' where id = $1`, [old.po])
    await expectOk(db, `${t} : puis finalisation acceptée`, `select ${s}.achats_finaliser_couts($1, null, null, $2, 'x')`, [old.po, U.admin])
    const ins = u => [`insert into ${s}.purchase_tax_params (label, nature, rate, confirmed_by, confirmed_on, source, created_by) values ('T', 'recuperable', 1, 'T', current_date, 'T', $1) returning id`, [u]]
    for (const [n, u] of [['Manager', U.manager], ['Commercial', U.commercial], ['auteur inconnu', null]]) await expectRefus(db, `${t} : taux enregistré par ${n} refusé`, ...ins(u), 'Admin')
    const id = (await expectOk(db, `${t} : taux enregistré par un Admin`, ...ins(U.admin)))?.[0].id
    await expectRefus(db, `${t} : taux retiré par un Manager refusé`, `update ${s}.purchase_tax_params set is_active = false, closed_by = $2 where id = $1`, [id, U.manager], 'Admin')
    await expectOk(db, `${t} : taux retiré par un Super admin`, `update ${s}.purchase_tax_params set is_active = false, closed_by = $2 where id = $1`, [id, U.superadmin])
  }
  // ------------------------------------------------------------------------------------------ mouvements exceptionnels
  const mex = (reason, ok = true) => [`insert into ${s}.stock_exceptional_moves (direction, warehouse_id, reason, attachments, created_by, no_process) values ('out', $1, $2, '[{"path":"x","name":"y"}]', $3, $4) returning id`, [g.whA, reason, U.manager, ok]]
  for (const [reason, m] of [['Livraison au client Alpha', 'bon de livraison'], ['Marchandise vendue ce matin', 'bon de livraison'], ['Réception du fournisseur', 'bon de réception'], ['Correction du stock', 'inventaire'], ['Écart constaté', 'inventaire'], ['Régularisation historique', 'inventaire'],
    ['Transfert vers Siguiri', 'transfert'], ['Consommation du véhicule', 'consommation interne'], ['Retour du client', 'retour'], ['Fût cassé', 'rebut'], ['PERTE au dépôt', 'rebut'], ['Produit périmé', 'rebut']]) await expectRefus(db, `${t} : motif « ${reason} » renvoyé vers sa procédure`, ...mex(reason), m)
  await expectRefus(db, `${t} : demande sans déclaration refusée`, ...mex('Échantillon remis à un laboratoire', false), 'aucune procédure dédiée')
  await expectOk(db, `${t} : cas sans procédure accepté`, ...mex('Échantillon remis à un laboratoire'))
}
// -------------------------------------------------------------------------------------------- documents
report('Espace « documents » fermé aux adresses publiques', await val(db, `select public from storage.buckets where id = 'documents'`) === false)
report('Pièces d’achat illisibles par un accès direct, dans les deux sociétés', /split_part/.test(await val(db, `select qual from pg_policies where policyname = 'Authenticated users can read documents'`) ?? '') )
for (const s of ['geg_guinee', 'geg_singapore']) report(`${s} : nouvelles fonctions fermées aux sessions des utilisateurs`, !(await val(db, `select has_function_privilege('authenticated', '${s}.cump_composition(uuid)', 'execute') or has_function_privilege('authenticated', '${s}.achats_finaliser_couts(uuid,jsonb,jsonb,uuid,text,boolean,boolean)', 'execute')`)))
const ko = results.filter(r => !r.ok)
console.log(`\n${results.length - ko.length}/${results.length} contrôles réussis`)
process.exit(ko.length ? 1 : 0)
