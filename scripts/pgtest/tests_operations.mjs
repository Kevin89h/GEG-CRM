// Tests of migration 2/3 (AR-3 inventories, AR-4 internal consumption, AR-5 returns and scrap, D-A typed credit notes,
// AR-6 CUMP, AR-12/AR-15 document registry) on the local Dev copy.
import { newDb, seed, S, U, one, val, expectRefus, expectOk, report, results, stockIn, stockAt } from './lib.mjs'

const db = await newDb()
const ids = await seed(db)
const g = ids[S]
await db.exec('begin')
const num = (x) => Number(x)
const near = (a, b) => Math.abs(num(a) - num(b)) < 0.01
const valo = (p) => one(db, `select * from ${S}.stock_valuation where product_id = $1`, [p])
const held = async (p) => num(await val(db, `select coalesce(sum(quantity),0) from ${S}.stock_levels where product_id = $1`, [p]))

// ------------------------------------------------------------------------------------------------ AR-6 CUMP
await stockIn(db, S, g.pA, g.whA, 20)           // stock existant : entrée manuelle, coût inconnu
await stockIn(db, S, g.pB, g.whA, 5)
let v = await valo(g.pA)
report('AR-6 entrée manuelle : quantité suivie, non valorisée (aucun coût inventé)', num(v.quantity) === 20 && num(v.quantity_valued) === 0 && v.unit_cost === null, JSON.stringify(v))

await db.query(`update public.companies set currency = 'GNF' where schema_name = $1`, [S])
await db.query(`insert into ${S}.exchange_rates (from_currency, to_currency, rate, effective_date) values ('USD', 'GNF', 10000, current_date - 1)`)
const po = await val(db, `insert into ${S}.purchase_orders (number, supplier_name, status, currency, freight_cost) values ('PO-OP1', 'Fournisseur', 'draft', 'USD', 100) returning id`)
const pol = await val(db, `insert into ${S}.purchase_order_lines (order_id, product_id, description, quantity, fob_unit_price, position) values ($1, $2, 'x', 10, 5, 0) returning id`, [po, g.pA])
await db.query(`update ${S}.purchase_orders set status = 'confirmed', tax_regime = 'sans_taxe', tax_justification = 'Test' where id = $1`, [po])
await db.query(`insert into ${S}.purchase_costs (order_id, type, label, amount, currency) values ($1, 'transport_maritime', 'Fret', 100, 'USD'), ($1, 'assurance', 'Assurance', 50, 'USD'), ($1, 'douane', 'Droits', 200000, 'GNF')`, [po])
await expectOk(db, 'Réception de 10 A (USD)', `select ${S}.achat_receptionner($1, 'BR/OP/1', $2::jsonb, $3)`,
  [po, JSON.stringify([{ order_line_id: pol, quantity: 10, unit_price: 5, warehouse_id: g.whA }]), U.manager])
const rl = await one(db, `select * from ${S}.purchase_reception_lines where order_line_id = $1`, [pol])
report('AR-6 coût d\'approche : FOB 5 + (fret 100 + droits 20) au prorata = 17 USD, assurance exclue',
  near(rl.cost_unit_original, 17) && rl.cost_currency === 'USD' && near(rl.exchange_rate, 10000) && near(rl.cost_unit, 170000) && rl.cost_provisional === true, JSON.stringify(rl))
v = await valo(g.pA)
report('AR-6 CUMP après réception : 30 détenus, 10 valorisés à 170 000', num(v.quantity) === 30 && num(v.quantity_valued) === 10 && near(v.unit_cost, 170000), JSON.stringify(v))
await expectRefus(db, 'AR-6 valorisation initiale par un Manager refusée', `select ${S}.cump_initialiser($1, 150000, 'x', $2)`, [g.pA, U.manager], 'Admin')
await expectRefus(db, 'AR-6 valorisation initiale sans justificatif refusée', `select ${S}.cump_initialiser($1, 150000, ' ', $2)`, [g.pA, U.admin], 'justificatif')
await expectOk(db, 'AR-6 valorisation initiale justifiée (Admin) : 20 à 150 000', `select ${S}.cump_initialiser($1, 150000, 'Facture fournisseur 2025 n° 12', $2)`, [g.pA, U.admin])
v = await valo(g.pA)
report('AR-6 CUMP = (10 × 170 000 + 20 × 150 000) / 30 = 156 666,67', num(v.quantity_valued) === 30 && near(v.unit_cost, 156666.6667), JSON.stringify(v))
await expectRefus(db, 'AR-6 seconde valorisation initiale refusée (tout est valorisé)', `select ${S}.cump_initialiser($1, 1, 'x', $2)`, [g.pA, U.admin], 'déjà')

// ------------------------------------------------------------------------------------------------ AR-4 consommation interne
const ci = await val(db, `insert into ${S}.internal_consumptions (warehouse_id, reason, beneficiary_type, beneficiary, responsible_user, created_by)
  values ($1, 'Vidange', 'vehicule', 'Camion RC-1234', $2, $2) returning id`, [g.whA, U.manager])
await db.query(`insert into ${S}.internal_consumption_lines (consumption_id, product_id, quantity) values ($1, $2, 2)`, [ci, g.pA])
await expectRefus(db, 'AR-4 un Commercial ne peut pas valider une consommation interne', `select ${S}.consommation_valider($1, $2)`, [ci, U.commercial], 'permissions')
const rci = await expectOk(db, 'AR-4 consommation interne validée (Manager)', `select ${S}.consommation_valider($1, $2) r`, [ci, U.manager])
report('AR-4 bon de sortie interne numéroté BSI/AAAA/NNNNN', /^BSI\/\d{4}\/\d{5}$/.test(rci?.[0]?.r?.number ?? ''), rci?.[0]?.r?.number)
report('AR-4 stock du dépôt A : 30 → 28', (await stockAt(db, S, g.pA, g.whA)) === 28)
const cil = await one(db, `select unit_cost from ${S}.internal_consumption_lines where consumption_id = $1`, [ci])
report('AR-4 sortie valorisée au CUMP', near(cil.unit_cost, 156666.6667), String(cil.unit_cost))
await expectRefus(db, 'AR-4 seconde validation refusée', `select ${S}.consommation_valider($1, $2)`, [ci, U.manager], 'brouillon')
await expectRefus(db, 'AR-15 ligne d\'un document validé non modifiable', `update ${S}.internal_consumption_lines set quantity = 1 where consumption_id = $1`, [ci], 'validé')
await expectRefus(db, 'AR-15 document validé non supprimable', `delete from ${S}.internal_consumptions where id = $1`, [ci], 'supprimé')
const ci2 = await val(db, `insert into ${S}.internal_consumptions (warehouse_id, reason, beneficiary_type, beneficiary, responsible_user, created_by)
  values ($1, 'Essai', 'equipement', 'Groupe électrogène', $2, $2) returning id`, [g.whA, U.manager])
await db.query(`insert into ${S}.internal_consumption_lines (consumption_id, product_id, quantity) values ($1, $2, 500)`, [ci2, g.pA])
await expectRefus(db, 'AR-4 consommation supérieure au stock refusée (jamais de négatif)', `select ${S}.consommation_valider($1, $2)`, [ci2, U.manager], 'insuffisant')
const dci = await one(db, `select * from ${S}.stock_documents where doc_type = 'BSI' and source_id = $1`, [ci])
report('AR-15 bon de sortie interne inscrit au registre, justificatif signé attendu', dci?.status === 'a_signer' && dci.responsible_user === U.manager, JSON.stringify(dci))

// ------------------------------------------------------------------------------------------------ AR-3 inventaire
await expectRefus(db, 'AR-3 un Commercial ne peut pas ouvrir un inventaire', `select ${S}.inventaire_ouvrir($1, 'mensuel', 'complet', null, $2)`, [g.whA, U.commercial], 'permissions')
const inv = await one(db, `select ${S}.inventaire_ouvrir($1, 'mensuel', 'complet', null, $2) r`, [g.whA, U.manager])
const sid = inv.r.session_id
const nlines = num(await val(db, `select count(*) from ${S}.inventory_counts where session_id = $1`, [sid]))
const blind = await one(db, `select count(*) filter (where theoretical is not null) n from ${S}.inventory_counts where session_id = $1`, [sid])
report('AR-3 session ouverte : produits du dépôt proposés, comptage à l\'aveugle (théorique non montré)', nlines === 2 && num(blind.n) === 0, `${nlines} lignes`)
await expectRefus(db, 'AR-3 second inventaire simultané du même dépôt refusé', `select ${S}.inventaire_ouvrir($1, 'intermediaire', 'complet', null, $2)`, [g.whA, U.manager], 'déjà en cours')
await expectRefus(db, 'AR-3 soumission avec des produits non comptés refusée', `select ${S}.inventaire_soumettre($1, $2)`, [sid, U.manager], 'sans quantité')
await db.query(`update ${S}.inventory_counts set counted = 25, counted_by = $2, counted_at = now() where session_id = $1 and product_id = $3`, [sid, U.manager, g.pA])
await db.query(`update ${S}.inventory_counts set counted = 5, counted_by = $2, counted_at = now() where session_id = $1 and product_id = $3`, [sid, U.admin, g.pB])
await expectOk(db, 'AR-3 comptage soumis', `select ${S}.inventaire_soumettre($1, $2)`, [sid, U.manager])
const ca = await one(db, `select * from ${S}.inventory_counts where session_id = $1 and product_id = $2`, [sid, g.pA])
report('AR-3 comparaison : théorique figé à la soumission (28), écart −3', num(ca.theoretical) === 28 && num(ca.counted) === 25, JSON.stringify({ t: ca.theoretical, c: ca.counted }))
await expectRefus(db, 'AR-3 validation par un Manager refusée', `select ${S}.inventaire_valider_session($1, $2)`, [sid, U.manager], 'Admin')
await expectRefus(db, 'AR-3 validation par la personne qui a saisi refusée', `select ${S}.inventaire_valider_session($1, $2)`, [sid, U.admin], 'autre personne')
await expectRefus(db, 'AR-3 écart non justifié : validation refusée', `select ${S}.inventaire_valider_session($1, $2)`, [sid, U.admin2], 'Justifiez')
report('AR-3 aucun ajustement avant la validation', (await stockAt(db, S, g.pA, g.whA)) === 28)
await db.query(`update ${S}.inventory_counts set recount = 26, justification = 'Recompté : 2 fûts percés retirés' where session_id = $1 and product_id = $2`, [sid, g.pA])
const rinv = await expectOk(db, 'AR-3 inventaire validé par un autre Admin', `select ${S}.inventaire_valider_session($1, $2) r`, [sid, U.admin2])
report('AR-3 ajustement au recomptage : 28 → 26', (await stockAt(db, S, g.pA, g.whA)) === 26)
report('AR-3 PV d\'inventaire numéroté et inscrit au registre', /^INV\//.test(rinv?.[0]?.r?.number ?? '') &&
  !!(await one(db, `select 1 from ${S}.stock_documents where doc_type = 'INV' and source_id = $1`, [sid])), rinv?.[0]?.r?.number)
const mv = await one(db, `select * from ${S}.stock_moves where doc_type = 'inventory' and doc_id = $1`, [sid])
report('AR-3 mouvement d\'ajustement tracé (−2, valorisé au CUMP)', mv && num(mv.quantity) === 2 && mv.direction === '-' && near(mv.unit_cost, 156666.6667), JSON.stringify(mv && { q: mv.quantity, d: mv.direction, c: mv.unit_cost }))
// stock modifié entre le comptage et la validation
const inv2 = await one(db, `select ${S}.inventaire_ouvrir($1, 'intermediaire', 'partiel', array[$2]::uuid[], $3) r`, [g.whA, g.pB, U.manager])
await db.query(`update ${S}.inventory_counts set counted = 5, counted_by = $2 where session_id = $1`, [inv2.r.session_id, U.manager])
await db.query(`select ${S}.inventaire_soumettre($1, $2)`, [inv2.r.session_id, U.manager])
await stockIn(db, S, g.pB, g.whA, 1)
await expectRefus(db, 'AR-3 stock modifié depuis le comptage : validation refusée (recomptage)', `select ${S}.inventaire_valider_session($1, $2)`, [inv2.r.session_id, U.admin], 'bougé')

// ------------------------------------------------------------------------------------------------ AR-5 / D-A retour client
const f = await one(db, `insert into ${S}.invoices (number, status, account_id, currency, issue_date) values ('FAC-OP1', 'draft', $1, 'GNF', current_date) returning id`, [g.client])
const fl = await val(db, `insert into ${S}.invoice_lines (invoice_id, product_id, description, quantity, unit_price, position, line_type) values ($1, $2, 'x', 5, 1000, 0, 'product') returning id`, [f.id, g.pA])
await expectOk(db, 'Facture de 5 A émise', `update ${S}.invoices set status = 'sent' where id = $1`, [f.id])
const prep = await one(db, `select ${S}.livraison_preparer($1, 'BL/OP/1', $2) r`, [f.id, U.admin])
const dn = prep.r.delivery_note_id ?? prep.r.id ?? prep.r.dn_id
const dl = await val(db, `select id from ${S}.delivery_note_lines where delivery_note_id = $1 and line_type <> 'comment'`, [dn])
await expectOk(db, 'Livraison de 5 A', `select ${S}.livraison_confirmer($1, $2::jsonb, $3)`, [dn, JSON.stringify([{ id: dl, quantity: 5, warehouse_id: g.whA }]), U.manager])
const dbl = await one(db, `select * from ${S}.stock_documents where doc_type = 'BL' and source_id = $1`, [dn])
report('AR-12 BL livré inscrit au registre : justificatif signé attendu', dbl?.status === 'a_signer', JSON.stringify(dbl))
const nMoves = num(await val(db, `select count(*) from ${S}.stock_moves`))
await expectOk(db, 'AR-12 justificatif signé joint : BL clôturé', `select ${S}.justificatif_ajouter($1, 'bl/BL-OP-1.pdf', 'BL signé.pdf', $2)`, [dbl.id, U.commercial])
report('AR-12 le justificatif ne crée aucun mouvement', num(await val(db, `select count(*) from ${S}.stock_moves`)) === nMoves)
await expectRefus(db, 'AR-12 second justificatif refusé (déjà clôturé)', `select ${S}.justificatif_ajouter($1, 'x.pdf', 'x', $2)`, [dbl.id, U.commercial], 'déjà')

const cr = await val(db, `insert into ${S}.customer_returns (invoice_id, warehouse_id, reason, created_by) values ($1, $2, 'Erreur de référence client', $3) returning id`, [f.id, g.whA, U.manager])
await db.query(`insert into ${S}.customer_return_lines (return_id, invoice_line_id, delivery_note_line_id, product_id, quantity, condition) values
  ($1, $2, $3, $4, 2, 'bon'), ($1, $2, $3, $4, 1, 'endommage')`, [cr, fl, dl, g.pA])
await expectRefus(db, 'AR-5 retour client validé par un Manager refusé', `select ${S}.retour_client_valider($1, $2)`, [cr, U.manager], 'Admin')
const before = await stockAt(db, S, g.pA, g.whA)
await expectOk(db, 'AR-5 retour client validé (Admin)', `select ${S}.retour_client_valider($1, $2)`, [cr, U.admin])
const iso = await val(db, `select id from ${S}.warehouses where parent_id = $1 and kind = 'isolated'`, [g.whA])
report('AR-5 bon état → dépôt A (+2), endommagé → emplacement isolé (+1)', (await stockAt(db, S, g.pA, g.whA)) === before + 2 && iso && (await stockAt(db, S, g.pA, iso)) === 1)
const dsp = await one(db, `select * from ${S}.stock_disponibilite where product_id = $1`, [g.pA])
report('AR-5 marchandise isolée non vendable (hors disponible)', num(dsp.isole) === 1 && num(dsp.disponible_immediat) === before + 2 - num(dsp.reserve), JSON.stringify(dsp))
report('AR-5 aucun avoir créé automatiquement', !(await one(db, `select 1 from ${S}.invoices where credit_of = $1`, [f.id])))
const cr2 = await val(db, `insert into ${S}.customer_returns (invoice_id, warehouse_id, reason, created_by) values ($1, $2, 'x', $3) returning id`, [f.id, g.whA, U.manager])
await db.query(`insert into ${S}.customer_return_lines (return_id, invoice_line_id, delivery_note_line_id, product_id, quantity, condition) values ($1, $2, $3, $4, 3, 'bon')`, [cr2, fl, dl, g.pA])
await expectRefus(db, 'D-A double retour : plus que le livré refusé (5 livrés, 3 déjà retournés)', `select ${S}.retour_client_valider($1, $2)`, [cr2, U.admin], 'supérieur')

// ------------------------------------------------------------------------------------------------ D-A avoirs typés
const avr = async (n, kind, qty, of = f.id, ofLine = fl) => {
  const id = await val(db, `insert into ${S}.invoices (number, status, account_id, currency, credit_of, credit_kind) values ($1, 'draft', $2, 'GNF', $3, $4) returning id`, [n, g.client, of, kind])
  await db.query(`insert into ${S}.invoice_lines (invoice_id, product_id, description, quantity, unit_price, position, line_type, credit_of_line) values ($1, $2, 'x', $3, 1000, 0, 'product', $4)`, [id, g.pA, -qty, ofLine])
  return id
}
const a0 = await val(db, `insert into ${S}.invoices (number, status, account_id, currency) values ('AVR-OP-0', 'draft', $1, 'GNF') returning id`, [g.client])
await expectRefus(db, 'D-A avoir sans type ni facture d\'origine refusé', `update ${S}.invoices set status = 'sent' where id = $1`, [a0], 'type')
const a1x = await avr('AVR-OP-1X', 'retour', 4)
await expectRefus(db, 'D-A avoir pour retour de 4 refusé : 3 seulement revenus physiquement (bon de retour validé)', `update ${S}.invoices set status = 'sent' where id = $1`, [a1x], 'revenu')
await db.query(`delete from ${S}.invoices where id = $1`, [a1x])
const a1 = await avr('AVR-OP-1', 'retour', 3)
const mr = num(await val(db, `select count(*) from ${S}.stock_moves`))
await expectOk(db, 'D-A avoir pour retour de 3 (= revenus physiquement, ≤ 5 livrés) émis', `update ${S}.invoices set status = 'sent' where id = $1`, [a1])
report('D-A avoir pour retour : aucun mouvement de stock (la remise en stock vient du bon de retour seulement)', num(await val(db, `select count(*) from ${S}.stock_moves`)) === mr)
const a2 = await avr('AVR-OP-2', 'retour', 1)
await expectRefus(db, 'D-A avoirs de retour cumulés au-delà du revenu physiquement refusés (3 + 1 > 3)', `update ${S}.invoices set status = 'sent' where id = $1`, [a2], 'revenu')
const a3 = await avr('AVR-OP-3', 'annulation', 1)
await expectRefus(db, 'D-A annulation d\'une marchandise déjà livrée refusée (reste 0)', `update ${S}.invoices set status = 'sent' where id = $1`, [a3], 'non livré|restant')
const a4 = await avr('AVR-OP-4', 'commercial', 1)
const m0 = num(await val(db, `select count(*) from ${S}.stock_moves`))
await expectOk(db, 'D-A avoir commercial émis', `update ${S}.invoices set status = 'sent' where id = $1`, [a4])
report('D-A avoir commercial : aucun mouvement de stock', num(await val(db, `select count(*) from ${S}.stock_moves`)) === m0)

// ------------------------------------------------------------------------------------------------ AR-5 retour fournisseur
const sr = await val(db, `insert into ${S}.supplier_returns (order_id, warehouse_id, reason, created_by) values ($1, $2, 'Non conforme', $3) returning id`, [po, g.whA, U.manager])
await db.query(`insert into ${S}.supplier_return_lines (return_id, reception_line_id, product_id, quantity) values ($1, $2, $3, 3)`, [sr, rl.id, g.pA])
await expectRefus(db, 'AR-5 retour fournisseur validé par un Manager refusé', `select ${S}.retour_fournisseur_valider($1, $2)`, [sr, U.manager], 'Admin')
const b2 = await stockAt(db, S, g.pA, g.whA)
const rsr = await expectOk(db, 'AR-5 retour fournisseur validé (Admin)', `select ${S}.retour_fournisseur_valider($1, $2) r`, [sr, U.admin])
report('AR-5 retour fournisseur : sortie de 3, bon BRF, avoir fournisseur attendu',
  (await stockAt(db, S, g.pA, g.whA)) === b2 - 3 && /^BRF\//.test(rsr?.[0]?.r?.number ?? '') && (await val(db, `select credit_status from ${S}.supplier_returns where id = $1`, [sr])) === 'attendu')
await expectOk(db, 'AR-5 suivi de l\'avoir fournisseur modifiable après validation', `update ${S}.supplier_returns set credit_status = 'recu', supplier_credit_ref = 'CN-55' where id = $1`, [sr])
await expectRefus(db, 'AR-5 motif d\'un retour validé non modifiable', `update ${S}.supplier_returns set reason = 'autre' where id = $1`, [sr], 'validé')
const sr2 = await val(db, `insert into ${S}.supplier_returns (order_id, warehouse_id, reason, created_by) values ($1, $2, 'x', $3) returning id`, [po, g.whA, U.manager])
await db.query(`insert into ${S}.supplier_return_lines (return_id, reception_line_id, product_id, quantity) values ($1, $2, $3, 8)`, [sr2, rl.id, g.pA])
await expectRefus(db, 'AR-5 retour fournisseur au-delà du reçu refusé (10 reçus, 3 déjà retournés)', `select ${S}.retour_fournisseur_valider($1, $2)`, [sr2, U.admin], 'supérieur')

// ------------------------------------------------------------------------------------------------ AR-5 mise au rebut
const sc = await val(db, `insert into ${S}.stock_scraps (warehouse_id, reason, justification, created_by) values ($1, 'Produit périmé', 'Constat du 03/12', $2) returning id`, [iso, U.manager])
await db.query(`insert into ${S}.stock_scrap_lines (scrap_id, product_id, quantity) values ($1, $2, 1)`, [sc, g.pA])
await expectRefus(db, 'AR-5 mise au rebut sans justificatif joint refusée', `select ${S}.rebut_valider($1, $2)`, [sc, U.admin], 'justificatif')
await db.query(`update ${S}.stock_scraps set attachments = '["rebut/photo1.jpg"]' where id = $1`, [sc])
await expectRefus(db, 'AR-5 mise au rebut validée par un Manager refusée', `select ${S}.rebut_valider($1, $2)`, [sc, U.manager], 'Admin')
const rsc = await expectOk(db, 'AR-5 mise au rebut validée (Admin) depuis l\'emplacement isolé', `select ${S}.rebut_valider($1, $2) r`, [sc, U.admin])
report('AR-5 sortie définitive et PV de mise au rebut', (await stockAt(db, S, g.pA, iso)) === 0 && /^PVR\//.test(rsc?.[0]?.r?.number ?? ''))

// ------------------------------------------------------------------------------------------------ AR-6 coûts définitifs, cohérence
await db.query(`insert into ${S}.purchase_costs (order_id, type, label, amount, currency) values ($1, 'dechargement', 'Déchargement', 10, 'USD')`, [po])
await expectRefus(db, 'AR-6 coûts définitifs par un Manager refusés', `select ${S}.cump_couts_definitifs($1, $2, 'x')`, [po, U.manager], 'Admin')
const vb = await valo(g.pA)
await expectOk(db, 'AR-6 coûts définitifs (Admin) : 17 → 18 USD', `select ${S}.cump_couts_definitifs($1, $2, 'Facture transitaire reçue')`, [po, U.admin])
const va = await valo(g.pA)
const corr = await one(db, `select * from ${S}.stock_cost_history where product_id = $1 and event = 'correction'`, [g.pA])
report('AR-6 correction tracée (ancien coût conservé) et CUMP ajusté à la hausse', corr && near(corr.unit_cost, 180000) && num(va.unit_cost) > num(vb.unit_cost) && /170000/.test(corr.note), JSON.stringify({ avant: vb.unit_cost, apres: va.unit_cost, note: corr?.note }))
report('AR-6 réception passée en coût définitif', (await val(db, `select cost_provisional from ${S}.purchase_reception_lines where id = $1`, [rl.id])) === false)
await expectRefus(db, 'AR-6 coûts définitifs une seconde fois refusés', `select ${S}.cump_couts_definitifs($1, $2, 'x')`, [po, U.admin], 'déjà')
report('AR-6 quantité valorisée = stock détenu (tous dépôts)', num(va.quantity) === await held(g.pA), `${va.quantity} / ${await held(g.pA)}`)
const hist = num(await val(db, `select count(*) from ${S}.stock_cost_history where product_id = $1`, [g.pA]))
const moves = num(await val(db, `select count(*) from ${S}.stock_moves where product_id = $1 and type <> 'transfer'`, [g.pA]))
report('AR-6 historique : une ligne par mouvement + initialisation + correction', hist === moves + 2, `${hist} lignes, ${moves} mouvements`)

// écart de transfert validé : la valeur sort aussi
const t = await val(db, `insert into ${S}.stock_transfers (from_warehouse_id, to_warehouse_id, created_by) values ($1, $2, $3) returning id`, [g.whA, g.whB, U.manager])
const tl = await val(db, `insert into ${S}.stock_transfer_lines (transfer_id, product_id, quantity) values ($1, $2, 4) returning id`, [t, g.pA])
await db.query(`select ${S}.transfert_expedier($1, $2)`, [t, U.manager])
const bt0 = await val(db, `select proof_expected_from = 'infinity' from ${S}.stock_documents where doc_type = 'BT' and source_id = $1`, [t])
await db.query(`select ${S}.transfert_receptionner($1, $2::jsonb, $3)`, [t, JSON.stringify([{ line_id: tl, quantity: 3 }]), U.manager])
const bt1 = await val(db, `select proof_expected_from <= now() from ${S}.stock_documents where doc_type = 'BT' and source_id = $1`, [t])
report('AR-15 bon de transfert inscrit au départ ; délai du justificatif compté à partir de la réception', bt0 === true && bt1 === true, `${bt0} / ${bt1}`)
await db.query(`update ${S}.stock_transfer_lines set gap_reason = 'Fût perdu' where id = $1`, [tl])
await db.query(`select ${S}.transfert_receptionner($1, '[]'::jsonb, $2, true)`, [t, U.manager])
await db.query(`select ${S}.transfert_valider_ecart($1, $2, 'Perte confirmée par le chauffeur')`, [t, U.admin])
const vt = await valo(g.pA)
report('AR-6 écart de transfert validé : quantité valorisée = stock détenu', num(vt.quantity) === await held(g.pA), `${vt.quantity} / ${await held(g.pA)}`)

// ------------------------------------------------------------------------------------------------ D-C Singapour
const sg = ids.geg_singapore
await stockIn(db, 'geg_singapore', sg.pA, sg.whA, 4)
const sinv = await one(db, `select geg_singapore.inventaire_ouvrir($1, 'mensuel', 'complet', null, $2) r`, [sg.whA, U.manager])
report('D-C Singapour : inventaire par le même moteur', !!sinv.r.session_id)

const ko = results.filter(r => !r.ok)
console.log(`\n${results.length - ko.length}/${results.length} OK`)
process.exit(ko.length ? 1 : 0)
