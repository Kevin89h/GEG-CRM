// Parcours 2, vente stockée (migration 20261230120000) : quantités d'un devis confirmé, marchandise déjà livrée depuis le devis,
// devis dont la facture est annulée, réponse au demandeur d'un doublon, marchandise isolée.
import { openSnapshot } from './q.mjs'
import { MIGRATIONS, seed, expectRefus, expectOk, report, results, val, one, U, stockIn, stockAt, dispo } from './lib.mjs'

let seq = 0
function kit(db, s, g) {
  const quote = async (rows, client = g.client) => {
    const id = await val(db, `insert into ${s}.sales_orders (number, status, account_id, currency) values ($1, 'draft', $2, 'GNF') returning id`, ['DEV-P2-' + ++seq, client])
    const l = []
    for (const [p, q] of rows) l.push(await val(db, `insert into ${s}.sales_order_lines (order_id, product_id, description, quantity, unit_price) values ($1, $2, 'x', $3, 1000) returning id`, [id, p, q]))
    return { id, l }
  }
  const confirm = o => db.query(`update ${s}.sales_orders set status = 'confirmed' where id = $1`, [o.id])
  const invoice = async (o, rows) => {
    const id = await val(db, `insert into ${s}.invoices (number, status, account_id, currency, order_id, issue_date) values ($1, 'draft', $2, 'GNF', $3, current_date) returning id`, ['FAC-P2-' + ++seq, g.client, o.id])
    for (const [i, p, q] of rows) await db.query(`insert into ${s}.invoice_lines (invoice_id, product_id, description, quantity, unit_price, order_line_id) values ($1, $2, 'x', $3, 1000, $4)`, [id, p, q, o.l[i]])
    await db.query(`update ${s}.sales_orders set status = 'invoiced' where id = $1`, [o.id])
    return id
  }
  const deliver = async (o, i, p, q, wh = g.whA) => {
    const dn = await val(db, `insert into ${s}.delivery_notes (number, order_id, status, user_id) values ($1, $2, 'draft', $3) returning id`, ['BL/P2/' + ++seq, o.id, U.manager])
    await db.query(`insert into ${s}.delivery_note_lines (delivery_note_id, order_line_id, product_id, description, quantity, qty_delivered, warehouse_id, position, line_type) values ($1, $2, $3, 'x', $4, $4, $5, 0, 'product')`, [dn, o.l[i], p, q, wh])
    await db.query(`select ${s}.livraison_confirmer($1, '[]'::jsonb, $2)`, [dn, U.manager])
    return dn
  }
  return { quote, confirm, invoice, deliver }
}
const NEW = MIGRATIONS.find(f => f.includes('20261230120000'))
{
  const db = await openSnapshot(MIGRATIONS.filter(f => f < NEW)), g = (await seed(db)).geg_guinee, s = 'geg_guinee', k = kit(db, s, g)
  await db.exec('begin'); await stockIn(db, s, g.pA, g.whA, 10)
  const o = await k.quote([[g.pA, 4]]); await k.confirm(o); await k.deliver(o, 0, g.pA, 4)
  const b = await k.quote([[g.pA, 5]], g.client2); await k.confirm(b); const f = await k.invoice(o, [[0, g.pA, 4]])
  await expectRefus(db, 'Rappel, AVANT : facture d\'un devis déjà livré refusée à tort (4 livrés demandés une seconde fois)', `update ${s}.invoices set status = 'sent' where id = $1`, [f], 'disponibilité')
  await db.query(`update ${s}.sales_order_lines set quantity = 100 where id = $1`, [b.l[0]])
  report('Rappel, AVANT : devis confirmé porté à 100 sans contrôle, disponibilité négative', Number((await dispo(db, s, g.pA)).disponibilite_commerciale) < 0)
}
const db = await openSnapshot(MIGRATIONS), ids = await seed(db)
await db.exec('begin')
for (const s of ['geg_guinee', 'geg_singapore']) {
  const g = ids[s], t = s === 'geg_guinee' ? 'Guinée' : 'Singapour', k = kit(db, s, g), dc = async p => Number((await dispo(db, s, p)).disponibilite_commerciale)
  await stockIn(db, s, g.pA, g.whA, 20)
  const setQ = (o, i, q) => [`update ${s}.sales_order_lines set quantity = $2 where id = $1`, [o.l[i], q]]
  // ---------------------------------------------------------------- quantités d'un devis confirmé
  const o = await k.quote([[g.pA, 12]]); await k.confirm(o)
  report(`${t} : devis de 12 confirmé, 8 restent disponibles`, await dc(g.pA) === 8)
  await expectRefus(db, `${t} : porter le devis confirmé à 21 est refusé`, ...setQ(o, 0, 21), 'disponibilité commerciale')
  await expectOk(db, `${t} : le porter à 20, juste le disponible, est accepté`, ...setQ(o, 0, 20))
  report(`${t} : plus rien de disponible, jamais négatif`, await dc(g.pA) === 0)
  await expectOk(db, `${t} : le ramener à 12 est accepté et libère 8`, ...setQ(o, 0, 12))
  report(`${t} : 8 à nouveau disponibles`, await dc(g.pA) === 8)
  await expectRefus(db, `${t} : ajouter une ligne de 9 au devis confirmé est refusé`, `insert into ${s}.sales_order_lines (order_id, product_id, description, quantity, unit_price) values ($1, $2, 'x', 9, 1)`, [o.id, g.pA], 'disponibilité commerciale')
  await expectRefus(db, `${t} : changer le produit pour un produit sans stock est refusé`, `update ${s}.sales_order_lines set product_id = $2 where id = $1`, [o.l[0], g.pB], 'disponibilité commerciale')
  await expectOk(db, `${t} : ajouter une prestation est accepté (pas de stock)`, `insert into ${s}.sales_order_lines (order_id, product_id, description, quantity, unit_price) values ($1, $2, 'x', 50, 1)`, [o.id, g.pS])
  await expectOk(db, `${t} : changer un prix ne déclenche aucun contrôle`, `update ${s}.sales_order_lines set unit_price = 900 where id = $1`, [o.l[0]])
  const br = await k.quote([[g.pA, 1]], g.client2)
  await expectOk(db, `${t} : un brouillon peut dépasser (il ne réserve pas)`, ...setQ(br, 0, 500))
  await expectOk(db, `${t} : note ajoutée à un devis confirmé acceptée`, `insert into ${s}.sales_order_lines (order_id, description, quantity, unit_price, line_type) values ($1, 'note', 0, 0, 'comment')`, [o.id])
  // ---------------------------------------------------------------- livraison depuis le devis, puis facture
  await k.deliver(o, 0, g.pA, 5)
  report(`${t} : 5 livrés depuis le devis, disponible inchangé (8)`, await dc(g.pA) === 8 && await stockAt(db, s, g.pA, g.whA) === 15)
  await expectRefus(db, `${t} : ligne livrée non supprimable`, `delete from ${s}.sales_order_lines where id = $1`, [o.l[0]], 'déjà livré')
  await expectRefus(db, `${t} : quantité sous le livré refusée`, ...setQ(o, 0, 4), 'déjà livré')
  await expectRefus(db, `${t} : produit d'une ligne livrée non modifiable`, `update ${s}.sales_order_lines set product_id = $2 where id = $1`, [o.l[0], g.pB], 'déjà livré')
  await expectOk(db, `${t} : augmenter de 12 à 20 après 5 livrés reste possible (7 + 8)`, ...setQ(o, 0, 20))
  await expectRefus(db, `${t} : mais pas à 21`, ...setQ(o, 0, 21), 'disponibilité commerciale')
  await db.query(...setQ(o, 0, 12))
  await k.deliver(o, 0, g.pA, 7)
  const b = await k.quote([[g.pA, 8]], g.client2); await k.confirm(b)
  report(`${t} : 12 livrés, 8 réservés par un autre client, 0 disponible`, await dc(g.pA) === 0)
  const f = await k.invoice(o, [[0, g.pA, 12]])
  await expectOk(db, `${t} : la facture du devis entièrement livré est émise (rien n'est redemandé)`, `update ${s}.invoices set status = 'sent' where id = $1`, [f])
  const st = await one(db, `select delivery_state, remaining_qty::float r from ${s}.invoice_delivery_status where invoice_id = $1`, [f])
  report(`${t} : facture « livrée », 0 reste, disponible toujours 0`, st.delivery_state === 'livree' && st.r === 0 && await dc(g.pA) === 0)
  await expectRefus(db, `${t} : aucune seconde sortie possible depuis la facture`, `select ${s}.livraison_preparer($1, 'BL/X${seq}', $2)`, [f, U.manager], 'entièrement livrée')
  const c = await k.quote([[g.pA, 1]], g.client2)
  await expectRefus(db, `${t} : le contrôle reste entier pour une vraie nouvelle vente`, `update ${s}.sales_orders set status = 'confirmed' where id = $1`, [c.id], 'disponibilité commerciale')
  // ---------------------------------------------------------------- CH-07
  const fb = await k.invoice(b, [[0, g.pA, 8]])
  await expectRefus(db, `${t} : devis facturé (facture active) non annulable`, `update ${s}.sales_orders set status = 'cancelled' where id = $1`, [b.id], 'facture|facturé')
  await db.query(`update ${s}.invoices set status = 'cancelled' where id = $1`, [fb])
  report(`${t} : facture en brouillon annulée, le devis réserve encore 8`, await dc(g.pA) === 0)
  await expectRefus(db, `${t} : le reste du devis facturé reste figé (E1)`, `update ${s}.sales_orders set notes = 'x' where id = $1`, [b.id], 'seul le projet')
  await expectRefus(db, `${t} : retour en brouillon toujours refusé (E1)`, `update ${s}.sales_orders set status = 'draft' where id = $1`, [b.id], 'seul le projet')
  await expectOk(db, `${t} : le devis sans facture active est annulable`, `update ${s}.sales_orders set status = 'cancelled' where id = $1`, [b.id])
  report(`${t} : sa réservation est libérée (8)`, await dc(g.pA) === 8)
  // ---------------------------------------------------------------- doublon : réponse au demandeur
  const nb = () => val(db, `select count(*)::int from public.notifications where type = 'doublon_valide' and user_id = $1 and link = $2`, [U.commercial, '/ventes/devis/' + c.id])
  await db.query(`insert into ${s}.duplicate_alerts (doc_kind, doc_id, similaires, requested_by) values ('devis', $1, '[]', $2)`, [c.id, U.commercial])
  await expectRefus(db, `${t} : un Manager ne valide toujours pas un doublon`, `select ${s}.doublon_approuver('devis', $1, $2, 'non')`, [c.id, U.manager], 'Admin')
  report(`${t} : pas de message avant la validation`, await nb() === 0)
  await db.query(`select ${s}.doublon_approuver('devis', $1, $2, 'deux chantiers')`, [c.id, U.admin])
  report(`${t} : le demandeur est prévenu une fois, avec le lien du devis`, await nb() === 1)
  const d = await k.quote([[g.pA, 1]], g.client2)
  await db.query(`select ${s}.doublon_approuver('devis', $1, $2, 'moi-même')`, [d.id, U.admin])
  report(`${t} : aucun message quand l'Admin valide sans demande`, await val(db, `select count(*)::int from public.notifications where type = 'doublon_valide' and link = $1`, ['/ventes/devis/' + d.id]) === 0)
  // ---------------------------------------------------------------- marchandise isolée
  const iso = await val(db, `insert into ${s}.warehouses (name, is_active, kind) values ('Isolé P2', true, 'isolated') returning id`)
  await db.query(`insert into ${s}.stock_levels (product_id, warehouse_id, quantity) values ($1, $2, 3)`, [g.pA, iso])
  await k.confirm(d)
  await db.exec('savepoint iso'); let msg = ''
  try { await k.deliver(d, 0, g.pA, 1, iso) } catch (e) { msg = e.message }
  await db.exec('rollback to savepoint iso')
  report(`${t} : livraison depuis les marchandises isolées refusée`, /isolées/.test(msg), msg.slice(0, 110))
  await k.deliver(d, 0, g.pA, 1)
  report(`${t} : la même livraison depuis un dépôt normal passe`, await stockAt(db, s, g.pA, g.whA) === 7 && await stockAt(db, s, g.pA, iso) === 3)
}
const ko = results.filter(r => !r.ok)
console.log(`\n${results.length - ko.length}/${results.length} OK`)
process.exit(ko.length ? 1 : 0)
