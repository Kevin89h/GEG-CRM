// Structure du catalogue (migration 20270103120000) : listes contrôlées, classement, grades, conditionnements multiples, code PRD, fusion.
import { newDb, seed, expectRefus, expectOk, report, results, val, one, U, stockIn, stockAt, dispo, quote, invoice } from './lib.mjs'

const db = await newDb(), ids = await seed(db)
await db.exec('begin')
const rows = async (sql, p = []) => (await db.query(sql, p)).rows
for (const s of ['geg_guinee', 'geg_singapore']) {
  const g = ids[s], T = m => `${s} : ${m}`
  // ------------------------------------------------------------------ listes
  const v = (list, name, cap = null, mes = null, fam = null, fac = null) => [`insert into ${s}.catalog_values (list, name, capacity, measure, family, factor) values ($1, $2, $3, $4, $5, $6) returning name`, [list, name, cap, mes, fam, fac]]
  await db.query(...v('marque', 'Môtul Tech'))
  for (const n of ['MOTUL TECH', ' motul-tech ', 'Motul  Têch', 'MotulTech']) await expectRefus(db, T(`marque « ${n} » refusée comme doublon`), ...v('marque', n), 'Doublon refusé')
  await expectRefus(db, T('grade « SAE 15w40 » refusé comme doublon de 15W-40'), ...v('sae', 'SAE 15w40'), 'Doublon refusé.*15W-40')
  report(T('grade « 0w 60 » enregistré « 0W-60 »'), await val(db, ...v('sae', '0w 60')) === '0W-60')
  const lst = async l => (await rows(`select name from ${s}.catalog_values where list = $1 and is_active`, [l])).map(x => x.name)
  for (const [l, n] of [['marque', 22], ['sae', 14], ['sae_trans', 7], ['iso_vg', 10], ['nlgi', 6], ['contenant', 10], ['mesure', 6]]) report(T(`liste GEG « ${l} » : ${n} valeurs`), (await lst(l)).length === n, String((await lst(l)).length))
  report(T('22 conditionnements du fichier GEG'), Number(await val(db, `select count(*) from ${s}.units where kind is not null and is_active`)) === 22)
  await expectRefus(db, T('contenance en pièces refusée'), ...v('contenance', '', 12, 'pcs'), 'volume ou en poids')
  await expectRefus(db, T('grade SAE inventé refusé'), ...v('sae', 'EP2'), 'non reconnu')
  await expectRefus(db, T('« ISO VG 46 » refusé comme doublon'), ...v('iso_vg', 'ISO VG 46'), 'Doublon refusé')
  await expectRefus(db, T('NLGI 7 refusé'), ...v('nlgi', '7'), 'non reconnu')
  await expectRefus(db, T('contenance 1000 mL refusée comme doublon de 1 L'), ...v('contenance', '', 1000, 'mL'), 'Doublon refusé.*1 L')
  await expectRefus(db, T('unité équivalente au litre refusée'), ...v('mesure', 'dmc', null, null, 'volume', 1000), 'mesure déjà la même chose')
  await expectOk(db, T('unité cL acceptée'), ...v('mesure', 'cL', null, null, 'volume', 10))
  await expectRefus(db, T('75 cL puis 750 mL : doublon refusé'), `insert into ${s}.catalog_values (list, name, capacity, measure) values ('contenance', '', 75, 'cL'), ('contenance', '', 750, 'mL')`, [], 'Doublon')
  await expectRefus(db, T('suppression d\'une valeur refusée'), `delete from ${s}.catalog_values where name = '15W-40'`, [], 'ne se supprime pas')
  await expectRefus(db, T('un grade ne se renomme pas'), `update ${s}.catalog_values set name = '15W-50' where name = '15W-40'`, [], 'ne se modifie pas')

  // ------------------------------------------------------------------ conditionnements multiples
  const u = (k, c, m, n = null) => [`insert into ${s}.units (name, type, kind, capacity, measure, unit_count) values ('', 'unit', $1, $2, $3, $4) returning name`, [k, c, m, n]]
  report(T('carton de 12 x 1 L présent'), await val(db, `select name from ${s}.units where kind = 'carton'`) === 'Carton 12 x 1 L')
  report(T('carton de 24 pièces'), await val(db, ...u('carton', null, 'pcs', 24)) === 'Carton 24 unités')
  await expectOk(db, T('carton de 6 x 1 L : autre conditionnement'), ...u('carton', 1, 'L', 6))
  await expectRefus(db, T('même carton écrit en mL refusé'), ...u('carton', 1000, 'mL', 12), 'Doublon refusé')
  await expectRefus(db, T('carton d\'une seule unité sans contenance refusé'), ...u('carton', null, 'pcs', 1), '2 ou plus')
  await expectRefus(db, T('nombre d\'unités sans contenance refusé'), ...u('carton', null, 'L', 12), 'nombre positif')
  report(T('un seul bidon : nombre d\'unités non affiché'), await val(db, ...u('bidon', 500, 'mL', 1)) === 'Bidon 500 mL')
  await expectRefus(db, T('contenance hors liste refusée'), ...u('bidon', 3, 'L'), 'liste des contenances')
  await expectRefus(db, T('contenant hors liste refusé'), ...u('jerrican', 20, 'L'), 'inconnu')

  // ------------------------------------------------------------------ catégories
  const cat = async (n, p = null) => val(db, `select id from ${s}.product_categories where name = $1 and merged_into is null and parent_id is not distinct from $2`, [n, p])
  const lub = await cat('Lubrifiants'), gra = await cat('Graisses'), pneu = await cat('Pneus'), pre = await cat('Services'), rem = await cat('Remises'), aut = await cat('Autre')
  const mot = await cat('Huiles moteur', lub), hyd = await cat('Huiles hydrauliques', lub), tra = await cat('Huiles de transmission automobile', lub), eng = await cat('Huiles d\'engrenages industrielles', lub), ind = await cat('Huiles industrielles', lub), flu = await cat('Fluides techniques'), adb = await cat('AdBlue', flu)
  await expectRefus(db, T('sous-catégorie en double refusée'), `insert into ${s}.product_categories (name, parent_id) values ('HUILE  MOTEUR', $1)`, [lub], 'Doublon refusé : la sous-catégorie')
  await expectOk(db, T('même nom dans une autre catégorie accepté'), `insert into ${s}.product_categories (name, parent_id) values ('Huiles moteur', $1)`, [await cat('Pneus')])
  await expectRefus(db, T('sous-catégorie de sous-catégorie refusée'), `insert into ${s}.product_categories (name, parent_id) values ('X', $1)`, [mot], 'catégorie principale')
  report(T('9 catégories (dont Remises) et 24 sous-catégories du fichier GEG, plus celle du test'), JSON.stringify(await rows(`select count(*) filter (where parent_id is null)::int c, count(*) filter (where parent_id is not null)::int sc from ${s}.product_categories where merged_into is null and is_active and name <> 'Catégorie des tests'`)) === '[{"c":9,"sc":25}]', JSON.stringify(await rows(`select count(*) filter (where parent_id is null)::int c, count(*) filter (where parent_id is not null)::int sc from ${s}.product_categories where merged_into is null and is_active and name <> 'Catégorie des tests'`)))
  await expectRefus(db, T('sous-catégorie obligatoire sans sous-catégorie refusée'), `update ${s}.product_categories set sub_required = true where id = $1`, [await cat('Autre')], 'Créez d\'abord')

  // ------------------------------------------------------------------ fiche
  const fut = g.unit
  const f = o => { const x = { name: 'F', product_type: 'storable', unit_id: fut, category_id: pneu, ...o }, k = Object.keys(x); return [`insert into ${s}.products (${k}) values (${k.map((_, i) => '$' + (i + 1))}) returning *`, Object.values(x)] }
  const n1 = await one(db, ...f({})), n2 = await one(db, ...f({}))
  report(T('code PRD attribué par la base, à la suite'), /^PRD-\d{5}$/.test(n1.product_code) && Number(n2.product_code.slice(4)) === Number(n1.product_code.slice(4)) + 1, n1.product_code + ' ' + n2.product_code)
  await db.query(`delete from ${s}.products where id = $1`, [n2.id])
  report(T('un code n\'est jamais réutilisé'), Number((await one(db, ...f({}))).product_code.slice(4)) === Number(n1.product_code.slice(4)) + 2)
  await expectRefus(db, T('code PRD non modifiable'), `update ${s}.products set product_code = 'PRD-9' where id = $1`, [n1.id], 'ne se modifie pas')
  await expectRefus(db, T('catégorie obligatoire'), ...f({ category_id: null }), 'Catégorie obligatoire')
  await expectRefus(db, T('sous-catégorie obligatoire en lubrifiants'), ...f({ category_id: lub }), 'Sous-catégorie obligatoire')
  await expectRefus(db, T('sous-catégorie d\'une autre catégorie refusée'), ...f({ category_id: pneu, subcategory_id: mot }), 'ne correspond pas')
  await expectRefus(db, T('service en catégorie de marchandise refusé'), ...f({ product_type: 'service', unit_id: null }), 'ne convient pas')
  await expectOk(db, T('service sans conditionnement accepté'), ...f({ product_type: 'service', unit_id: null, category_id: pre }))
  await expectOk(db, T('remise acceptée'), ...f({ product_type: 'discount', unit_id: null, category_id: rem }))
  await expectRefus(db, T('remise refusée hors de la catégorie Remises'), ...f({ product_type: 'discount', unit_id: null, category_id: aut }), 'ne convient pas')
  await expectRefus(db, T('marchandise refusée dans Remises'), ...f({ category_id: rem }), 'ne convient pas')
  await expectRefus(db, T('Remises ne peut pas recevoir de marchandise'), `update ${s}.product_categories set product_types = array['discount','storable'] where id = $1`, [rem], 'que des remises')
  await expectOk(db, T('consommable accepté'), ...f({ product_type: 'consumable' }))
  report(T('grade écrit librement ramené à la liste'), (await one(db, ...f({ category_id: lub, subcategory_id: mot, grade: '15w40' }))).grade === 'SAE 15W-40')
  for (const [n, sc] of [['moteur', mot], ['hydraulique', hyd], ['d\'engrenages industrielle', eng]]) {
    await expectRefus(db, T('huile ' + n + ' sans grade refusée'), ...f({ category_id: lub, subcategory_id: sc }), 'obligatoire pour cette famille')
    await expectRefus(db, T('huile ' + n + ' : « Non applicable » refusé'), ...f({ category_id: lub, subcategory_id: sc, grade_na: true }), 'obligatoire pour cette famille')
  }
  for (const [n, sc] of [['transmission automobile', tra], ['industrielle', ind]]) {
    await expectRefus(db, T(n + ' sans grade ni « Non applicable » refusée'), ...f({ category_id: lub, subcategory_id: sc }), 'Non applicable')
    report(T(n + ' : « Non applicable » choisi, accepté'), (await one(db, ...f({ category_id: lub, subcategory_id: sc, grade_na: true }))).grade_na === true)
  }
  report(T('huile d\'engrenages industrielle : ISO VG'), (await one(db, ...f({ category_id: lub, subcategory_id: eng, grade: '220' }))).grade === 'ISO VG 220')
  await expectRefus(db, T('grade SAE refusé sur une huile d\'engrenages industrielle'), ...f({ category_id: lub, subcategory_id: eng, grade: '80W-90' }), 'n\'est pas dans la liste ISO VG')
  report(T('« Non applicable » effacé dès qu\'un grade est choisi, et hors sujet sur un pneu'), (await one(db, ...f({ category_id: lub, subcategory_id: tra, grade: '75w90', grade_na: true }))).grade_na === false && (await one(db, ...f({ grade_na: true }))).grade_na === false)
  await expectRefus(db, T('grade hors liste refusé'), ...f({ category_id: lub, subcategory_id: mot, grade: '16W-41' }), 'n\'est pas dans la liste SAE')
  await expectRefus(db, T('grade SAE sur une huile hydraulique refusé'), ...f({ category_id: lub, subcategory_id: hyd, grade: '15W-40' }), 'n\'est pas dans la liste ISO VG')
  report(T('huile hydraulique : ISO VG'), (await one(db, ...f({ category_id: lub, subcategory_id: hyd, grade: '46' }))).grade === 'ISO VG 46')
  await expectRefus(db, T('graisse sans grade NLGI refusée'), ...f({ category_id: gra }), 'NLGI obligatoire')
  report(T('graisse : NLGI'), (await one(db, ...f({ category_id: gra, grade: '2' }))).grade === 'NLGI 2')
  await expectRefus(db, T('grade refusé sur un pneu'), ...f({ grade: '46' }), 'Aucun grade')
  await expectRefus(db, T('grade refusé sur l\'AdBlue'), ...f({ category_id: flu, subcategory_id: adb, grade: '46' }), 'Aucun grade')
  report(T('huile de transmission : grade SAE transmission'), (await one(db, ...f({ category_id: lub, subcategory_id: tra, grade: '75w80' }))).grade === 'SAE 75W-80')
  await expectRefus(db, T('grade moteur refusé sur une huile de transmission'), ...f({ category_id: lub, subcategory_id: tra, grade: '5W-30' }), 'n\'est pas dans la liste SAE')
  await expectRefus(db, T('marque hors liste refusée'), ...f({ brand: 'Inconnue' }), 'n\'est pas dans la liste des marques')
  const m = await one(db, ...f({ brand: 'motul tech' })); report(T('marque ramenée à l\'écriture de la liste'), m.brand === 'Môtul Tech')
  await db.query(`update ${s}.catalog_values set name = 'MOTUL TECH' where list = 'marque' and name = 'Môtul Tech'`)
  report(T('orthographe corrigée dans la liste : corrigée sur la fiche'), await val(db, `select brand from ${s}.products where id = $1`, [m.id]) === 'MOTUL TECH')
  // ancienne fiche (avant les règles) : jamais bloquée tant que ces champs ne changent pas
  await db.exec(`alter table ${s}.products disable trigger catalogue_fiche_referentiels`)
  const old = await val(db, `insert into ${s}.products (name, product_type, brand, category_id, product_code) values ('VIEILLE', 'storable', 'marque libre', null, null) returning id`)
  await db.exec(`alter table ${s}.products enable trigger catalogue_fiche_referentiels`)
  await expectOk(db, T('ancienne fiche incomplète toujours modifiable'), `update ${s}.products set name = 'VIEILLE 2', sell_price = 3, reference = 'R-old' where id = $1`, [old])

  // ------------------------------------------------------------------ fusion
  const prod = async (name, o = {}) => (await one(db, ...f({ name, category_id: aut, brand: 'GEG', ...o }))).id
  const K = await prod('Huile K'), D = await prod('Huile D')
  await db.query(`update ${s}.products set sell_price = 10 where id in ($1, $2)`, [K, D])
  await stockIn(db, s, K, g.whA, 10); await stockIn(db, s, D, g.whA, 4); await stockIn(db, s, D, g.whB, 6)
  await db.query(`select ${s}.cump_initialiser($1, 100, 'test', $2)`, [K, U.admin]); await db.query(`select ${s}.cump_initialiser($1, 160, 'test', $2)`, [D, U.admin])
  const q1 = await quote(db, s, g, [[D, 2]]); await db.query(`update ${s}.sales_orders set status = 'confirmed' where id = $1`, [q1.id])
  const i1 = await invoice(db, s, g, [[D, 3], [K, 1]]); await db.query(`update ${s}.invoices set status = 'sent' where id = $1`, [i1.id])
  const qd = await quote(db, s, g, [[D, 5]])
  const F = (k, d, { user = U.admin, reason = 'Doublon de saisie', confirm = true, emp = null, prev = false } = {}) => [`select ${s}.fiches_fusionner($1, $2, $3, $4, $5, $6, $7) r`, [k, d, user, reason, confirm, emp, prev]]
  const pv = async (k, d) => val(db, ...F(k, d, { prev: true })), pv2 = async (k, d) => val(db, ...F(k, d, { prev: true, user: U.admin2 }))
  await expectRefus(db, T('fusion refusée au Manager'), ...F(K, D, { user: U.manager }), 'Seul un Admin')
  await expectRefus(db, T('récapitulatif refusé au Commercial'), ...F(K, D, { user: U.commercial, prev: true }), 'Seul un Admin')
  await expectRefus(db, T('une fiche avec elle-même refusée'), ...F(K, K, { prev: true }), 'deux fiches différentes')
  const other = s === 'geg_guinee' ? 'geg_singapore' : 'geg_guinee'
  await expectRefus(db, T('fiche de l\'autre société refusée'), ...F(K, ids[other].pA, { prev: true }), 'sociétés différentes')
  const p1 = await pv(K, D)
  report(T('récapitulatif : possible, 3 effets par dépôt justes'), p1.possible && JSON.stringify(p1.depots.map(x => [Number(x.conservee), Number(x.doublon), Number(x.apres)])) === '[[10,4,14],[0,6,6]]', JSON.stringify(p1.depots))
  report(T('récapitulatif : CUMP pondéré 130'), Number(p1.valorisation.apres.c) === 130 && Number(p1.valorisation.apres.q) === 20)
  report(T('récapitulatif : 5 réservés sur le doublon, 1 devis brouillon'), p1.reservations.reduce((a, x) => a + Number(x.quantite), 0) === 5 && p1.brouillons.devis === 1)
  report(T('le récapitulatif n\'écrit rien'), await stockAt(db, s, D, g.whA) === 4 && Number(await val(db, `select count(*) from ${s}.product_merges`)) === 0)
  // premier Admin : la demande
  const Dm = (k, d, { user = U.admin, reason = 'Doublon de saisie', confirm = true, emp = null } = {}) => [`select ${s}.fusion_demander($1, $2, $3, $4, $5, $6) r`, [k, d, user, reason, confirm, emp]]
  const Dc = (id, dec, { user = U.admin2, note = null, confirm = true, emp = null } = {}) => [`select ${s}.fusion_decider($1, $2, $3, $4, $5, $6) r`, [id, user, dec, note, confirm, emp]]
  /** Fusion complète : demandée par un Admin, validée par l'autre */
  const merge = async (label, k, d) => { const r = await val(db, ...Dm(k, d, { emp: (await pv(k, d)).empreinte })); return expectOk(db, T(label), ...Dc(r.id, 'valider', { emp: (await pv(k, d)).empreinte })) }
  await expectRefus(db, T('demande refusée au Manager'), ...Dm(K, D, { user: U.manager, emp: p1.empreinte }), 'Seul un Admin')
  await expectRefus(db, T('demande sans raison refusée'), ...Dm(K, D, { emp: p1.empreinte, reason: ' ' }), 'raison')
  await expectRefus(db, T('demande sans confirmation refusée'), ...Dm(K, D, { emp: p1.empreinte, confirm: false }), 'Confirmez')
  await expectRefus(db, T('demande sans récapitulatif refusée'), ...Dm(K, D), 'ont changé')
  await expectRefus(db, T('fusion directe, sans demande, refusée par la base'), ...F(K, D, { emp: p1.empreinte }), 'Double validation.*autre Admin')
  const r0 = await val(db, ...Dm(K, D, { emp: p1.empreinte }))
  report(T('demande enregistrée, rien n\'est fusionné'), /^FUS\//.test(r0.number) && await stockAt(db, s, D, g.whA) === 4 && Number(await val(db, `select count(*) from ${s}.product_merges`)) === 0 && await val(db, `select merged_into from ${s}.products where id = $1`, [D]) === null)
  await expectRefus(db, T('seconde demande sur la même fiche refusée'), ...Dm(D, K, { emp: (await pv(D, K)).empreinte }), 'déjà dans la demande')
  await expectRefus(db, T('le demandeur ne valide pas sa propre demande'), ...Dc(r0.id, 'valider', { user: U.admin, emp: p1.empreinte }), 'ne peut pas la valider')
  await expectRefus(db, T('le demandeur ne contourne pas par la fonction directe'), ...F(K, D, { emp: p1.empreinte }), 'ne peut pas la valider')
  await expectRefus(db, T('validation refusée au Manager'), ...Dc(r0.id, 'valider', { user: U.manager, emp: p1.empreinte }), 'Seul un Admin')
  await expectRefus(db, T('refus sans motif refusé'), ...Dc(r0.id, 'refuser'), 'motif')
  await expectRefus(db, T('un autre Admin n\'annule pas la demande'), ...Dc(r0.id, 'annuler'), 'Vous pouvez la refuser')
  await expectRefus(db, T('demande de l\'autre société introuvable'), `select ${other}.fusion_decider($1, $2, 'valider', null, true, null)`, [r0.id, U.admin2], 'introuvable')
  await expectRefus(db, T('demande non modifiable'), `update ${s}.product_merge_requests set reason = 'autre raison' where id = $1`, [r0.id], 'ne se modifie pas')
  await expectRefus(db, T('demande non supprimable'), `delete from ${s}.product_merge_requests where id = $1`, [r0.id], 'ne se supprime pas')
  await expectRefus(db, T('demandeur et valideur identiques refusés par la table'), `update ${s}.product_merge_requests set status = 'validee', decided_by = created_by where id = $1`, [r0.id], 'demande_deux_personnes')
  await expectRefus(db, T('trace de fusion sans demandeur refusée par la table'), `insert into ${s}.product_merges (number, keep_id, drop_id, reason, details, created_by) values ('X', $1, $2, 'r', '{}', $3)`, [K, D, U.admin], 'fusion_deux_personnes')
  await expectOk(db, T('refus motivé par le second Admin'), ...Dc(r0.id, 'refuser', { note: 'Produits différents' }))
  await expectRefus(db, T('une demande refusée ne se valide plus'), ...Dc(r0.id, 'valider', { emp: p1.empreinte }), 'déjà traitée')
  const rA = await val(db, ...Dm(K, D, { emp: (await pv(K, D)).empreinte }))
  await expectOk(db, T('le demandeur annule sa demande'), ...Dc(rA.id, 'annuler', { user: U.admin }))
  // identité modifiée entre la demande et la validation
  const rI = await val(db, ...Dm(K, D, { emp: (await pv(K, D)).empreinte }))
  await db.exec('savepoint ident'); await db.query(`update ${s}.products set name = 'Huile D bis' where id = $1`, [D])
  await expectRefus(db, T('fiche renommée depuis la demande : validation refusée'), ...Dc(rI.id, 'valider', { emp: (await pv(K, D)).empreinte }), 'a changé depuis la demande')
  await db.exec('rollback to savepoint ident')
  await db.exec('savepoint role'); await db.query(`update public.profiles set role = 'manager' where id = $1`, [U.admin])
  await expectRefus(db, T('demandeur qui n\'est plus Admin : validation refusée'), ...Dc(rI.id, 'valider', { emp: (await pv2(K, D)).empreinte }), 'n\'est plus Admin')
  await db.exec('rollback to savepoint role')
  await stockIn(db, s, D, g.whB, 1)
  await expectRefus(db, T('stock changé depuis le récapitulatif : refus'), ...Dc(rI.id, 'valider', { emp: p1.empreinte }), 'ont changé')
  await db.query(`select ${s}.cump_initialiser($1, 160, 'test', $2)`, [D, U.admin])
  const p2 = await pv(K, D), issued = JSON.stringify([await rows(`select * from ${s}.invoice_lines where invoice_id = $1 order by id`, [i1.id]), await rows(`select * from ${s}.sales_order_lines where order_id = $1`, [q1.id])])
  const val0 = Number(p2.valorisation.conservee.qv) * Number(p2.valorisation.conservee.c) + Number(p2.valorisation.doublon.qv) * Number(p2.valorisation.doublon.c)
  const mv = await rows(`select id, product_id, quantity from ${s}.stock_moves where product_id = $1 order by id`, [D])
  await expectOk(db, T('fusion validée par le second Admin, malgré un stock qui a vécu depuis la demande'), ...Dc(rI.id, 'valider', { emp: p2.empreinte }))
  const tr2 = await one(db, `select m.number, m.requested_by, m.created_by, q.status, q.decided_by from ${s}.product_merges m join ${s}.product_merge_requests q on q.id = m.request_id where m.drop_id = $1`, [D])
  report(T('les deux personnes sont tracées'), tr2.requested_by === U.admin && tr2.created_by === U.admin2 && tr2.decided_by === U.admin2 && tr2.status === 'validee' && tr2.number === rI.number)
  report(T('stock par dépôt consolidé, doublon à zéro'), await stockAt(db, s, K, g.whA) === 14 && await stockAt(db, s, K, g.whB) === 7 && await stockAt(db, s, D, g.whA) === 0 && await stockAt(db, s, D, g.whB) === 0)
  const vk = await one(db, `select * from ${s}.stock_valuation where product_id = $1`, [K]), vd = await one(db, `select * from ${s}.stock_valuation where product_id = $1`, [D])
  report(T('valeur totale inchangée au centime'), Math.abs(Number(vk.quantity_valued) * Number(vk.unit_cost) - val0) < 0.005 && Number(vd.quantity) === 0 && Number(vk.quantity) === 21, `${Number(vk.quantity_valued) * Number(vk.unit_cost)} / ${val0}`)
  report(T('réservations suivies par la fiche conservée'), Number((await dispo(db, s, K)).reserve) === 6 && Number((await dispo(db, s, D)).reserve) === 0)
  report(T('documents émis identiques au caractère près'), issued === JSON.stringify([await rows(`select * from ${s}.invoice_lines where invoice_id = $1 order by id`, [i1.id]), await rows(`select * from ${s}.sales_order_lines where order_id = $1`, [q1.id])]))
  report(T('devis brouillon passé à la fiche conservée'), await val(db, `select product_id from ${s}.sales_order_lines where order_id = $1`, [qd.id]) === K)
  report(T('anciens mouvements conservés sur l\'ancienne fiche'), JSON.stringify(mv) === JSON.stringify(await rows(`select id, product_id, quantity from ${s}.stock_moves where product_id = $1 and doc_type is distinct from 'fusion' order by id`, [D])))
  const dd = await one(db, `select * from ${s}.products where id = $1`, [D])
  report(T('doublon désactivé, jamais supprimé, relié à la fiche conservée'), dd.is_active === false && dd.merged_into === K && !!dd.product_code)
  report(T('mouvements de fusion : 2 par dépôt, même quantité'), Number(await val(db, `select count(*) from ${s}.stock_moves where doc_type = 'fusion'`)) === 4 && Number(await val(db, `select sum(case when type = 'in' then quantity else -quantity end) from ${s}.stock_moves where doc_type = 'fusion'`)) === 0)
  await expectRefus(db, T('fiche fusionnée non réactivable'), `update ${s}.products set is_active = true where id = $1`, [D], 'a été fusionnée dans')
  await expectRefus(db, T('fiche fusionnée non modifiable'), `update ${s}.products set name = 'Z' where id = $1`, [D], 'a été fusionnée dans')
  await expectRefus(db, T('fusion écrite à la main refusée'), `update ${s}.products set merged_into = $2 where id = $1`, [m.id, K], 'outil de fusion')
  await expectRefus(db, T('trace de fusion non modifiable'), `update ${s}.product_merges set reason = 'autre'`, [], 'ne se modifie pas')
  await expectRefus(db, T('double fusion refusée'), ...Dm(K, D, { emp: p2.empreinte }), 'déjà été fusionnée')

  // suite de la vie des documents émis avant la fusion
  const dn = (await val(db, `select ${s}.livraison_preparer($1, 'BL-F${s}', $2)`, [i1.id, U.manager])).id
  const dl = await rows(`select id, product_id, quantity from ${s}.delivery_note_lines where delivery_note_id = $1 order by position`, [dn])
  await expectOk(db, T('livraison d\'une facture émise avant la fusion'), `select ${s}.livraison_confirmer($1, $2::jsonb, $3)`, [dn, JSON.stringify(dl.map(x => ({ id: x.id, quantity: x.quantity, warehouse_id: g.whA }))), U.manager])
  report(T('la livraison sort de la fiche conservée (14 - 3 - 1)'), await stockAt(db, s, K, g.whA) === 10 && await stockAt(db, s, D, g.whA) === 0)
  const lm = await one(db, `select product_id, source_product_id from ${s}.stock_moves where doc_type = 'delivery_note' and doc_line_id = $1`, [dl.find(x => x.product_id === D).id])
  report(T('mouvement : fiche conservée, ancienne fiche tracée'), lm.product_id === K && lm.source_product_id === D)
  const ret = await val(db, `insert into ${s}.customer_returns (invoice_id, warehouse_id, reason, created_by) values ($1, $2, 'test', $3) returning id`, [i1.id, g.whA, U.manager])
  await db.query(`insert into ${s}.customer_return_lines (return_id, invoice_line_id, delivery_note_line_id, product_id, quantity, condition) values ($1, $2, $3, $4, 1, 'bon')`, [ret, i1.lids[0], dl.find(x => x.product_id === D).id, D])
  await expectOk(db, T('retour client d\'une livraison de l\'ancienne fiche'), `select ${s}.retour_client_valider($1, $2)`, [ret, U.admin])
  report(T('le retour rentre sur la fiche conservée'), await stockAt(db, s, K, g.whA) === 11 && Number(await val(db, `select quantity from ${s}.stock_valuation where product_id = $1`, [K])) === 18)
  const i2 = await invoice(db, s, g, [[D, 2]], { orderId: q1.id, orderLines: [q1.lids[0]] })
  report(T('facturer un devis confirmé avant la fusion : ligne sur la fiche conservée'), await val(db, `select product_id from ${s}.invoice_lines where invoice_id = $1`, [i2.id]) === K)
  report(T('stock_disponibilite juste après les opérations'), Number((await dispo(db, s, K)).physique) === 18 && Number((await dispo(db, s, K)).reserve) === 2)
  // chaîne de fusions
  const Z = await prod('Huile Z')
  await merge('fusion en chaîne (D dans K, puis K dans Z)', Z, K)
  report(T('chaîne aplatie : D et K mènent à Z'), await val(db, `select count(*)::int from ${s}.products where merged_into = $1`, [Z]) === 2 && await val(db, `select ${s}.fiche_active($1)`, [D]) === Z)
  report(T('stock et réservations toujours justes'), await stockAt(db, s, Z, g.whA) === 11 && await stockAt(db, s, Z, g.whB) === 7 && Number((await dispo(db, s, Z)).reserve) === 2)
  // refus
  const bid = await val(db, `select id from ${s}.units where name = 'Bidon 20 L'`), c12 = await val(db, `select id from ${s}.units where name = 'Carton 12 x 1 L'`), b1 = await val(db, `select id from ${s}.units where name = 'Bidon 1 L'`)
  const B = await prod('B', { unit_id: bid }), C12 = await prod('C', { unit_id: c12 }), B1 = await prod('B1', { unit_id: b1 }), Svc = (await one(db, ...f({ product_type: 'service', unit_id: null, category_id: pre }))).id
  const no = async (label, k, d, re) => { const p = await pv(k, d); report(T(label), !p.possible && re.test(p.blocages.join(' ')), p.blocages.join(' ').slice(0, 130)) }
  await no('conditionnements différents : fusion impossible', Z, B, /Conditionnements différents/)
  await no('carton 12 x 1 L et bidon 1 L : fusion impossible', C12, B1, /Conditionnements différents/)
  await no('marchandise et service : fusion impossible', Z, Svc, /type d'article/)
  // compatibilité et informations d'identification
  const con = await prod('Conso', { product_type: 'consumable' }), other2 = await prod('Autre marque', { brand: 'SHELL' }), nob = await prod('Sans marque', { brand: null })
  await no('marchandise et consommable : fusion impossible', Z, con, /type d'article/)
  await no('marques différentes : fusion impossible', Z, other2, /Marques différentes/)
  await no('marque absente : fusion impossible', Z, nob, /doublon PRD-\d+ : marque/)
  await no('marque absente sur la fiche à conserver : fusion impossible', nob, Z, /à conserver PRD-\d+ : marque/)
  const oil = (n, o) => prod(n, { category_id: lub, ...o }), m1 = await oil('Moteur 1', { subcategory_id: mot, grade: '15W-40' }), m2 = await oil('Moteur 2', { subcategory_id: mot, grade: '5W-30' }), m3 = await oil('Moteur 3', { subcategory_id: mot, grade: '15W-40' })
  await no('grades différents : fusion impossible', m1, m2, /Grades différents/)
  report(T('mêmes marque, type, grade et conditionnement : fusion possible'), (await pv(m1, m3)).possible)
  const t1 = await oil('Boîte 1', { subcategory_id: tra, grade: '75W-90' }), t2 = await oil('Boîte 2', { subcategory_id: tra, grade_na: true })
  await no('grade d\'un côté, non applicable de l\'autre : fusion impossible', t1, t2, /non applicable sur l'autre/)
  const gn = await prod('Huile GEG 15W40 vrac')
  await no('grade lisible dans le nom mais absent de la fiche : fusion impossible', Z, gn, /grade \(le nom indique « 15W40 »\)/)
  await no('ancienne fiche incomplète : tout ce qui manque est nommé', Z, old, /catégorie, conditionnement de la liste.*Marques différentes/)
  report(T('catégories différentes : à vérifier, sans bloquer seule'), (await pv(Z, m1)).avertissements.some(x => /catégorie/.test(x)))
  const X = await prod('X'); await stockIn(db, s, X, g.whA, 5)
  const tr = await val(db, `insert into ${s}.stock_transfers (from_warehouse_id, to_warehouse_id, created_by) values ($1, $2, $3) returning id`, [g.whA, g.whB, U.manager])
  await db.query(`insert into ${s}.stock_transfer_lines (transfer_id, product_id, quantity) values ($1, $2, 2)`, [tr, X])
  await no('transfert non terminé : fusion impossible', Z, X, /transfert/)
  await expectRefus(db, T('fusion bloquée refusée dès la demande'), ...Dm(Z, X, { emp: (await pv(Z, X)).empreinte }), 'Fusion impossible.*Aucune demande')
  // coûts provisoires
  const Y = await prod('Y')
  const po = await val(db, `insert into ${s}.purchase_orders (number, status, supplier_name, currency, order_date) values ('PO-F', 'draft', 'F', 'GNF', current_date) returning id`)
  {
    const pl = await val(db, `insert into ${s}.purchase_order_lines (order_id, product_id, description, quantity, fob_unit_price) values ($1, $2, 'l', 10, 50) returning id`, [po, Y])
    const pd = await pv(Z, Y); report(T('commande en brouillon : fusion possible, brouillon signalé'), pd.possible && pd.brouillons.commandes === 1)
    await db.exec(`alter table ${s}.purchase_orders disable trigger user`); await db.query(`update ${s}.purchase_orders set status = 'confirmed' where id = $1`, [po]); await db.exec(`alter table ${s}.purchase_orders enable trigger user`)
    await no('achat à recevoir : fusion impossible', Z, Y, /à recevoir/)
    await expectOk(db, T('réception'), `select ${s}.achat_receptionner($1, 'BR-F', $2::jsonb, $3)`, [po, JSON.stringify([{ order_line_id: pl, quantity: 10, warehouse_id: g.whA }]), U.manager])
    await no('coûts provisoires d\'un stock restant : fusion impossible', Z, Y, /provisoires \(PO-F\)/)
  }
}
// ------------------------------------------------------------------ même identifiant technique dans les deux sociétés (245 fiches copiées)
{
  const empreinte = async s => { const o = {}; for (const { t } of await rows(`select table_name t from information_schema.tables where table_schema = $1 and table_type = 'BASE TABLE' order by 1`, [s])) o[t] = await val(db, `select md5(coalesce(string_agg(x::text, '|' order by x::text), '')) from ${s}.${t} x`); return o }
  const twins = []
  for (const n of ['Jumelle 1', 'Jumelle 2']) {
    const id = await val(db, 'select gen_random_uuid()'); twins.push(id)
    for (const s of ['geg_guinee', 'geg_singapore']) await db.query(`insert into ${s}.products (id, name, product_type, unit_id, category_id, brand) select $1, $2, 'storable', $3, id, 'GEG' from ${s}.product_categories where name = 'Pneus' and parent_id is null`, [id, n, ids[s].unit])
  }
  for (const [s, o] of [['geg_guinee', 'geg_singapore'], ['geg_singapore', 'geg_guinee']]) {
    await db.exec('savepoint jumelles')
    await stockIn(db, s, twins[1], ids[s].whA, 7)
    const before = await empreinte(o), seen = await empreinte(s)
    await db.query(`update ${s}.products set name = 'Jumelle modifiée', sell_price = 99, is_active = true where id = $1`, [twins[0]])
    const p = await val(db, `select ${s}.fiches_fusionner($1, $2, $3, null, false, null, true)`, [twins[0], twins[1], U.admin])
    const r = await val(db, `select ${s}.fusion_demander($1, $2, $3, 'Même pneu saisi deux fois', true, $4)`, [twins[0], twins[1], U.admin, p.empreinte])
    await db.query(`select ${s}.fusion_decider($1, $2, 'valider', null, true, $3)`, [r.id, U.admin2, (await val(db, `select ${s}.fiches_fusionner($1, $2, $3, null, false, null, true)`, [twins[0], twins[1], U.admin2])).empreinte])
    const after = await empreinte(o), mine = await empreinte(s)
    report(`Identifiant commun, modification et fusion dans ${s} : les ${Object.keys(before).length} tables de ${o} identiques au caractère près`, JSON.stringify(before) === JSON.stringify(after), Object.keys(before).filter(t => before[t] !== after[t]).join())
    report(`Contrôle du contrôle : ${s}, elle, a bien changé`, ['products', 'stock_levels', 'product_merges'].every(t => seen[t] !== mine[t]))
    await db.exec('rollback to savepoint jumelles')
  }
}
for (const [k, ok] of [['admin', true], ['superadmin', true], ['manager', false], ['commercial', false]]) report(`${k} ${ok ? 'peut' : 'ne peut pas'} fusionner`, (await val(db, `select 'catalogue.fusion' = any (public.effective_permissions($1, 'geg_guinee'))`, [U[k]])) === ok)
report('Tables réservées au serveur', Number(await val(db, `select count(*) from information_schema.role_table_grants where table_name in ('catalog_values', 'product_merges', 'product_merge_requests') and grantee in ('anon', 'authenticated')`)) === 0)
const ko = results.filter(r => !r.ok)
console.log(`\n${results.length - ko.length}/${results.length} OK`)
process.exit(ko.length ? 1 : 0)
