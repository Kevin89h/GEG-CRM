// Tests of migration 1/3 (engine security, reservations AR-1, transfers AR-2, S-xx guards) on the local Dev copy.
import { newDb, seed, S, U, one, val, expectRefus, expectOk, report, results, stockIn, stockAt, dispo, quote, invoice } from './lib.mjs'

const db = await newDb()
const ids = await seed(db)
const g = ids[S]
await db.exec("begin")
// Le contrôle des doublons commerciaux (AR-11, migration 3/3) a sa propre batterie : neutralisé ici, où les scénarios
// enchaînent volontairement des devis et factures semblables pour un même client.
for (const sc of ['geg_guinee', 'geg_singapore']) for (const t of ['invoices', 'sales_orders'])
  await db.exec(`alter table ${sc}.${t} disable trigger stock_regles_doublons`)

// --- S-09 : aucune écriture directe dans les tables de stock depuis le navigateur
await db.exec(`savepoint s9; set local role authenticated; select set_config('request.jwt.claim.sub', '${U.admin}', true)`)
try { await db.query(`insert into ${S}.stock_levels (product_id, warehouse_id, quantity) values ($1, $2, 999)`, [g.pA, g.whA]); report('S-09 écriture directe stock_levels refusée', false) }
catch (e) { report('S-09 écriture directe stock_levels refusée', /permission denied|violates row-level/i.test(e.message), e.message.slice(0, 90)) }
await db.exec('rollback to savepoint s9')
await db.exec(`savepoint s9b; set local role authenticated; select set_config('request.jwt.claim.sub', '${U.admin}', true)`)
try { await db.query(`insert into ${S}.stock_moves (type, product_id, to_warehouse_id, quantity) values ('in', $1, $2, 5)`, [g.pA, g.whA]); report('S-09 écriture directe stock_moves refusée', false) }
catch (e) { report('S-09 écriture directe stock_moves refusée', /permission denied|violates row-level/i.test(e.message), e.message.slice(0, 90)) }
await db.exec('rollback to savepoint s9b')

// --- Mouvements manuels limités (AR-2, AR-3, AR-5)
await stockIn(db, S, g.pA, g.whA, 10)
await stockIn(db, S, g.pB, g.whA, 5)
report('Entrées de test : A = 10 au dépôt A', (await stockAt(db, S, g.pA, g.whA)) === 10)
await expectRefus(db, 'Mouvement manuel de transfert refusé (bon de transfert obligatoire)',
  `select ${S}.stock_appliquer('transfer', $1, $2, $3, 1, $4, null, 'x')`, [g.pA, g.whA, g.whB, U.admin], 'bon de transfert')
await expectRefus(db, 'Ajustement manuel refusé (inventaire validé obligatoire)',
  `select ${S}.stock_appliquer('adjustment', $1, null, $2, 12, $3, null, 'x')`, [g.pA, g.whA, U.admin], 'inventaire')
await expectRefus(db, 'Destruction manuelle refusée (mise au rebut validée)',
  `select ${S}.stock_appliquer('destroyed', $1, $2, null, 1, $3, null, 'x')`, [g.pA, g.whA, U.admin], 'rebut')
await expectRefus(db, 'Mouvement manuel sans motif refusé', `select ${S}.stock_appliquer('in', $1, null, $2, 1, $3, null, null)`, [g.pA, g.whA, U.admin], 'motif')


// --- AR-1 : réservation à l'acceptation du devis
const q1 = await quote(db, S, g, [[g.pA, 6]])
let d = await dispo(db, S, g.pA)
report('Devis brouillon : ne réserve pas', Number(d.reserve) === 0, `réservé ${d.reserve}`)
await expectOk(db, 'Devis 1 (6 A) accepté', `update ${S}.sales_orders set status = 'confirmed' where id = $1`, [q1.id])
d = await dispo(db, S, g.pA)
report('Devis accepté : 6 réservés, disponible immédiat 4', Number(d.reserve) === 6 && Number(d.disponible_immediat) === 4, JSON.stringify(d))
const q2 = await quote(db, S, g, [[g.pA, 5]], g.client2)
await expectRefus(db, 'Devis 2 (5 A) refusé : dépasse la disponibilité commerciale (4)', `update ${S}.sales_orders set status = 'confirmed' where id = $1`, [q2.id], 'disponibilit')
const q3 = await quote(db, S, g, [[g.pA, 4]], g.client2)
await expectOk(db, 'Devis 3 (4 A) accepté : exactement la disponibilité restante', `update ${S}.sales_orders set status = 'confirmed' where id = $1`, [q3.id])

// --- Facture issue du devis 1 : reprend la réservation, sans double comptage
const f1 = await invoice(db, S, g, [[g.pA, 6]], { orderId: q1.id, orderLines: q1.lids })
await db.query(`update ${S}.sales_orders set status = 'invoiced' where id = $1`, [q1.id])
d = await dispo(db, S, g.pA)
report('Facture brouillon issue du devis : la réservation reste 10 (6 + 4)', Number(d.reserve) === 10, `réservé ${d.reserve}`)
await expectOk(db, 'Facture issue du devis émise (reprend la réservation du devis)', `update ${S}.invoices set status = 'sent' where id = $1`, [f1.id])
d = await dispo(db, S, g.pA)
report('Après émission : toujours 10 réservés (pas de double comptage)', Number(d.reserve) === 10, `réservé ${d.reserve}`)
const f2 = await invoice(db, S, g, [[g.pA, 1]])
await expectRefus(db, 'Facture directe (1 A) refusée : tout est réservé', `update ${S}.invoices set status = 'sent' where id = $1`, [f2.id], 'disponibilit')

// --- S-05 : contournements
await expectRefus(db, 'S-05 facture créée directement « payée » refusée',
  `insert into ${S}.invoices (number, status, account_id, currency) values ('FAC-X1', 'paid', $1, 'GNF')`, [g.client], 'brouillon')
await expectRefus(db, 'S-05 passage brouillon → payée contrôlé (refusé faute de disponibilité)', `update ${S}.invoices set status = 'paid' where id = $1`, [f2.id], 'disponibilit')
await expectRefus(db, 'S-05 paiement sur une facture brouillon refusé',
  `insert into ${S}.payments (invoice_id, amount, currency) values ($1, 100, 'GNF')`, [f2.id], 'émise')
await expectRefus(db, 'Facture émise : retour en brouillon refusé', `update ${S}.invoices set status = 'draft' where id = $1`, [f1.id], 'brouillon')

// --- Livraison de la facture : le stock baisse, la réservation aussi
const prep = await one(db, `select ${S}.livraison_preparer($1, 'BL/TEST/1', $2) r`, [f1.id, U.admin])
const dn1 = prep.r.delivery_note_id ?? prep.r.id ?? prep.r.dn_id
const dl1 = await one(db, `select id from ${S}.delivery_note_lines where delivery_note_id = $1 and line_type <> 'comment'`, [dn1])
await expectOk(db, 'Livraison partielle 4/6 de la facture', `select ${S}.livraison_confirmer($1, $2::jsonb, $3)`,
  [dn1, JSON.stringify([{ id: dl1.id, quantity: 4, warehouse_id: g.whA }]), U.admin])
d = await dispo(db, S, g.pA)
report('Après livraison de 4 : physique 6, réservé 6 (2 + 4)', Number(d.physique) === 6 && Number(d.reserve) === 6, JSON.stringify(d))
await expectRefus(db, 'S-01 annulation d\'un BL livré refusée', `update ${S}.delivery_notes set status = 'cancelled' where id = $1`, [dn1], 'livr')

// --- S-07 : ligne de BL d'une autre fiche que la ligne de facture
await expectRefus(db, 'S-07 ligne de BL sur une autre fiche que la ligne de facture refusée',
  `insert into ${S}.delivery_note_lines (delivery_note_id, product_id, description, quantity, position, line_type, invoice_line_id) values ($1, $2, 'x', 1, 9, 'product', $3)`,
  [dn1, g.pB, f1.lids[0]], 'même fiche')

// --- S-02 : devis livré directement, puis facturé : la facture n'est plus « à livrer »
await stockIn(db, S, g.pB, g.whB, 10)
const q4 = await quote(db, S, g, [[g.pB, 3]])
await db.query(`update ${S}.sales_orders set status = 'confirmed' where id = $1`, [q4.id])
const dnq = await val(db, `insert into ${S}.delivery_notes (number, account_id, status, order_id) values ('BL/TEST/Q4', $1, 'draft', $2) returning id`, [g.client, q4.id])
const dlq = await val(db, `insert into ${S}.delivery_note_lines (delivery_note_id, product_id, description, quantity, position, line_type, order_line_id) values ($1, $2, 'x', 3, 0, 'product', $3) returning id`, [dnq, g.pB, q4.lids[0]])
await expectOk(db, 'S-02 livraison depuis le devis (3 B)', `select ${S}.livraison_confirmer($1, $2::jsonb, $3)`, [dnq, JSON.stringify([{ id: dlq, quantity: 3, warehouse_id: g.whB }]), U.admin])
const f4 = await invoice(db, S, g, [[g.pB, 3]], { orderId: q4.id, orderLines: q4.lids })
await db.query(`update ${S}.sales_orders set status = 'invoiced' where id = $1`, [q4.id])
await expectOk(db, 'S-02 facture du devis livré émise', `update ${S}.invoices set status = 'sent' where id = $1`, [f4.id])
const st4 = await one(db, `select delivery_state, remaining_qty from ${S}.invoice_delivery_status where invoice_id = $1`, [f4.id])
report('S-02 la facture du devis déjà livré est « livrée » (reste 0)', st4.delivery_state === 'livree' && Number(st4.remaining_qty) === 0, JSON.stringify(st4))
await expectRefus(db, 'S-02 aucune seconde livraison possible pour cette facture', `select ${S}.livraison_preparer($1, 'BL/TEST/2', $2)`, [f4.id, U.admin])
// Facture historique sans lien de ligne : répartition par produit
const q5 = await quote(db, S, g, [[g.pB, 2]])
await db.query(`update ${S}.sales_orders set status = 'confirmed' where id = $1`, [q5.id])
const dnq5 = await val(db, `insert into ${S}.delivery_notes (number, account_id, status, order_id) values ('BL/TEST/Q5', $1, 'draft', $2) returning id`, [g.client, q5.id])
const dlq5 = await val(db, `insert into ${S}.delivery_note_lines (delivery_note_id, product_id, description, quantity, position, line_type, order_line_id) values ($1, $2, 'x', 2, 0, 'product', $3) returning id`, [dnq5, g.pB, q5.lids[0]])
await db.query(`select ${S}.livraison_confirmer($1, $2::jsonb, $3)`, [dnq5, JSON.stringify([{ id: dlq5, quantity: 2, warehouse_id: g.whB }]), U.admin])
const f5 = await invoice(db, S, g, [[g.pB, 2]], { orderId: q5.id })
await db.query(`update ${S}.invoices set status = 'sent' where id = $1`, [f5.id])
const st5 = await one(db, `select delivery_state from ${S}.invoice_delivery_status where invoice_id = $1`, [f5.id])
report('S-02 facture ancienne (sans lien de ligne) d\'un devis livré : « livrée » par produit', st5.delivery_state === 'livree', JSON.stringify(st5))

// --- D-A type 2 : avoir d'annulation de la marchandise non livrée (2 restantes sur f1)
const av = await val(db, `insert into ${S}.invoices (number, status, account_id, currency, credit_of, credit_kind) values ('AVR-T1', 'draft', $1, 'GNF', $2, 'annulation') returning id`, [g.client, f1.id])
await db.query(`insert into ${S}.invoice_lines (invoice_id, product_id, description, quantity, unit_price, position, line_type, credit_of_line) values ($1, $2, 'annul', -2, 1000, 0, 'product', $3)`, [av, g.pA, f1.lids[0]])
await db.query(`update ${S}.invoices set status = 'sent' where id = $1`, [av])
const st1 = await one(db, `select delivery_state, remaining_qty, cancelled_qty from ${S}.invoice_delivery_status where invoice_id = $1`, [f1.id])
report('D-A annulation : reste à livrer 0, annulé 2, facture « livrée »', Number(st1.remaining_qty) === 0 && Number(st1.cancelled_qty) === 2 && st1.delivery_state === 'livree', JSON.stringify(st1))
d = await dispo(db, S, g.pA)
report('D-A annulation : réservation libérée (réservé = 4, devis 3)', Number(d.reserve) === 4, `réservé ${d.reserve}`)

// --- AR-2 : transferts en deux étapes
const t1 = await val(db, `insert into ${S}.stock_transfers (from_warehouse_id, to_warehouse_id, created_by) values ($1, $2, $3) returning id`, [g.whB, g.whA, U.manager])
const tl1 = await val(db, `insert into ${S}.stock_transfer_lines (transfer_id, product_id, quantity) values ($1, $2, 4) returning id`, [t1, g.pB])
await expectRefus(db, 'AR-9 un Commercial ne peut pas effectuer de transfert', `select ${S}.transfert_expedier($1, $2)`, [t1, U.commercial], 'permissions')
const tl1b = await val(db, `insert into ${S}.stock_transfer_lines (transfer_id, product_id, quantity) values ($1, $2, 50) returning id`, [t1, g.pB])
await expectRefus(db, 'AR-2 départ refusé si le stock du dépôt d\'origine est insuffisant', `select ${S}.transfert_expedier($1, $2)`, [t1, U.manager], 'insuffisant')
await db.query(`delete from ${S}.stock_transfer_lines where id = $1`, [tl1b])
const beforeB = await stockAt(db, S, g.pB, g.whB)
await expectOk(db, 'AR-2 départ du transfert (Manager)', `select ${S}.transfert_expedier($1, $2)`, [t1, U.manager])
d = await dispo(db, S, g.pB)
report('AR-2 en transit : origine −4, 4 en transit, disponibilité commerciale inchangée',
  (await stockAt(db, S, g.pB, g.whB)) === beforeB - 4 && Number(d.en_transit) === 4, JSON.stringify(d))
await expectRefus(db, 'AR-2 second départ du même transfert refusé', `select ${S}.transfert_expedier($1, $2)`, [t1, U.manager], 'déjà')
await expectRefus(db, 'AR-2 réception supérieure à l\'expédié refusée', `select ${S}.transfert_receptionner($1, $2::jsonb, $3)`, [t1, JSON.stringify([{ line_id: tl1, quantity: 5 }]), U.manager], 'supérieure')
await expectOk(db, 'AR-2 réception partielle 3/4', `select ${S}.transfert_receptionner($1, $2::jsonb, $3)`, [t1, JSON.stringify([{ line_id: tl1, quantity: 3 }]), U.manager])
await expectRefus(db, 'AR-2 clôture avec écart sans motif refusée', `select ${S}.transfert_receptionner($1, '[]'::jsonb, $2, true)`, [t1, U.manager], 'motif')
await db.query(`update ${S}.stock_transfer_lines set gap_reason = 'Fût percé en route' where id = $1`, [tl1])
await expectOk(db, 'AR-2 clôture de la réception avec écart motivé', `select ${S}.transfert_receptionner($1, '[]'::jsonb, $2, true)`, [t1, U.manager])
await expectRefus(db, 'AR-2 validation de l\'écart par un Manager refusée', `select ${S}.transfert_valider_ecart($1, $2, 'ok')`, [t1, U.manager], 'Admin')
await expectOk(db, 'AR-2 validation de l\'écart par un Admin', `select ${S}.transfert_valider_ecart($1, $2, 'Perte constatée')`, [t1, U.admin])
d = await dispo(db, S, g.pB)
report('AR-2 après validation : plus rien en transit, destination +3', Number(d.en_transit) === 0 && (await stockAt(db, S, g.pB, g.whA)) === 5 + 3, JSON.stringify(d))
const nums = (await db.query(`select number from ${S}.stock_transfers order by created_at`)).rows.map(r => r.number)
report('S-14 numéro de transfert attribué au départ (BT/AAAA/00001)', /^BT\/\d{4}\/00001$/.test(nums[0]), nums.join(','))

// --- S-11 : dépôt avec stock non désactivable
await expectRefus(db, 'S-11 désactivation d\'un dépôt qui contient du stock refusée', `update ${S}.warehouses set is_active = false where id = $1`, [g.whA], 'stock')

// --- S-04 : achats
const po = await val(db, `insert into ${S}.purchase_orders (number, supplier_name, status, currency) values ('PO-T1', 'Fournisseur', 'draft', 'USD') returning id`)
const pol = await val(db, `insert into ${S}.purchase_order_lines (order_id, product_id, description, quantity, fob_unit_price, position) values ($1, $2, 'x', 10, 5, 0) returning id`, [po, g.pA])
await db.query(`update ${S}.purchase_orders set status = 'confirmed', tax_regime = 'sans_taxe', tax_justification = 'Test' where id = $1`, [po])
await expectRefus(db, 'S-04 statut « reçue » posé à la main refusé', `update ${S}.purchase_orders set status = 'received' where id = $1`, [po], 'réception')
await expectOk(db, 'Réception partielle 4/10 par le moteur', `select ${S}.achat_receptionner($1, 'BR/T/1', $2::jsonb, $3)`,
  [po, JSON.stringify([{ order_line_id: pol, quantity: 4, unit_price: 5, warehouse_id: g.whA }]), U.manager])
await expectRefus(db, 'S-04 ligne réceptionnée non supprimable', `delete from ${S}.purchase_order_lines where id = $1`, [pol], 'supprim|validée')
await expectRefus(db, 'S-04 quantité commandée inférieure au reçu refusée', `update ${S}.purchase_order_lines set quantity = 3 where id = $1`, [pol], 'inférieure|validée')
await expectRefus(db, 'S-04 annulation après réception refusée', `update ${S}.purchase_orders set status = 'cancelled' where id = $1`, [po])
await expectRefus(db, 'S-04 retour à « confirmée » après réception refusé', `update ${S}.purchase_orders set status = 'confirmed', tax_regime = 'sans_taxe', tax_justification = 'Test' where id = $1`, [po], 'arrière')

// --- S-14 : numérotation verrouillée et initialisée sur l'existant
await db.query(`insert into ${S}.delivery_notes (number, account_id, status, created_at) values ('BL/2026/00041', $1, 'draft', '2026-11-01')`, [g.client])
const n1 = await val(db, `select ${S}.numero_suivant('BL', '2026-12-05')`)
const n2 = await val(db, `select ${S}.numero_suivant('BL', '2026-12-05')`)
report('S-14 numérotation BL : reprend après le plus grand existant, sans doublon', n1 === 'BL/2026/00042' && n2 === 'BL/2026/00043', `${n1}, ${n2}`)

// --- D-C : Singapour, même moteur
const sg = ids.geg_singapore
await stockIn(db, 'geg_singapore', sg.pA, sg.whA, 7)
const dsg = await dispo(db, 'geg_singapore', sg.pA)
report('D-C Singapour : entrée et disponibilité par le même moteur', Number(dsg.physique) === 7, JSON.stringify(dsg))

const ko = results.filter(r => !r.ok)
console.log(`\n${results.length - ko.length}/${results.length} OK`)
process.exit(ko.length ? 1 : 0)
