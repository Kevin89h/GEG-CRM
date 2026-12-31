// Ajustements de stock (migration 20270102120000) : réservés aux Admins, justifiés, validés par une autre personne, tracés.
import fs from 'node:fs'
import path from 'node:path'
import { openSnapshot } from './q.mjs'
import { MIGRATIONS, seed, expectRefus, expectOk, report, results, val, one, U, stockIn, stockAt } from './lib.mjs'

const NEW = MIGRATIONS.find(f => f.includes('20270102120000'))
const RB = path.join(path.dirname(NEW), '..', 'rollback', path.basename(NEW).replace('.sql', '_rollback.sql'))
const db = await openSnapshot(MIGRATIONS), ids = await seed(db)
await db.exec('begin')
for (const s of ['geg_guinee', 'geg_singapore']) {
  const g = ids[s], J = x => JSON.stringify(x), N = t => `${s} : ${t}`
  await stockIn(db, s, g.pA, g.whA, 25); await stockIn(db, s, g.pB, g.whA, 10)
  const call = (u, lines, wh = g.whA) => [`select ${s}.ajustement_soumettre($1, $2::jsonb, $3, null) r`, [wh, J(lines), u]]
  const L = (p, counted, shown, justification = 'Deux bidons percés') => ({ product_id: p, counted, shown, justification })
  await expectRefus(db, N('un Manager ne peut pas proposer un ajustement'), ...call(U.manager, [L(g.pA, 22, 25)]), 'Admin')
  await expectRefus(db, N('un Commercial non plus'), ...call(U.commercial, [L(g.pA, 22, 25)]), 'Admin')
  await expectRefus(db, N('sans justification'), ...call(U.admin, [L(g.pA, 22, 25, ' ')]), 'Justification')
  await expectRefus(db, N('quantité négative'), ...call(U.admin, [L(g.pA, -1, 25)]), 'invalide')
  await expectRefus(db, N('quantité absente'), ...call(U.admin, [L(g.pA, null, 25)]), 'invalide')
  await expectRefus(db, N('sans écart'), ...call(U.admin, [L(g.pA, 25, 25)]), 'Aucun écart')
  await expectRefus(db, N('stock affiché périmé'), ...call(U.admin, [L(g.pA, 22, 24)]), 'a changé')
  await expectRefus(db, N('produit en double'), ...call(U.admin, [L(g.pA, 22, 25), L(g.pA, 21, 25)]), 'deux fois')
  await expectRefus(db, N('prestation'), ...call(U.admin, [L(g.pS, 2, 0)]), 'pas suivi en stock')
  await expectRefus(db, N('aucune ligne'), ...call(U.admin, []), 'Aucun écart')
  report(N('refus sans trace ni effet'), Number(await val(db, `select count(*) from ${s}.inventory_sessions`)) === 0 && await stockAt(db, s, g.pA, g.whA) === 25)

  const r = await expectOk(db, N('ajustement 25 → 22 et 10 → 12 proposé par un Admin'), ...call(U.admin, [L(g.pA, 22, 25), L(g.pB, 12, 10, 'Deux seaux retrouvés')]))
  const id = r[0].r.session_id, ok = u => [`select ${s}.inventaire_valider_session($1, $2) r`, [id, u]]
  report(N('stock inchangé avant validation'), await stockAt(db, s, g.pA, g.whA) === 25 && await stockAt(db, s, g.pB, g.whA) === 10)
  await expectRefus(db, N('même produit déjà en attente'), ...call(U.admin2, [L(g.pA, 20, 25)]), 'attend déjà')
  await expectRefus(db, N('comptage du dépôt refusé pendant l\'attente'), `select ${s}.inventaire_ouvrir($1, 'mensuel', 'complet', null, $2)`, [g.whA, U.manager], 'attend sa validation')
  await expectRefus(db, N('validation par son auteur'), ...ok(U.admin), 'autre personne')
  await expectRefus(db, N('validation par un Manager'), ...ok(U.manager), 'Admin')
  await db.query(`update ${s}.inventory_counts set recount = 21, recounted_by = $2 where session_id = $1 and product_id = $3`, [id, U.admin2, g.pA])
  await expectRefus(db, N('validation par la personne qui a recompté'), ...ok(U.admin2), 'autre personne')
  const v = await expectOk(db, N('validation par un Super admin'), ...ok(U.superadmin))
  report(N('stock = quantité constatée'), await stockAt(db, s, g.pA, g.whA) === 21 && await stockAt(db, s, g.pB, g.whA) === 12)
  const m = await one(db, `select * from ${s}.stock_moves where doc_id = $1 and product_id = $2`, [id, g.pA])
  report(N('mouvement automatique, motif et tiret court'), Number(m.quantity) === 4 && m.direction === '-' && m.reason === 'ajustement' && m.reference === v[0].r.number && m.notes.includes(' - Deux bidons') && !/[—–]/.test(m.notes), m.notes)
  report(N('PV inscrit au registre des documents'), !!(await val(db, `select 1 from ${s}.stock_documents where source_id = $1`, [id])))
  await expectRefus(db, N('seconde validation'), ...ok(U.superadmin), 'pas à valider')

  // an Admin who recounts during the control of a Manager's count cannot validate alone
  const o = await one(db, `select ${s}.inventaire_ouvrir($1, 'intermediaire', 'complet', null, $2) r`, [g.whA, U.manager]), sid = o.r.session_id
  await expectRefus(db, N('ajustement refusé pendant un comptage du dépôt'), ...call(U.admin, [L(g.pA, 20, 21)]), 'en cours')
  await db.query(`update ${s}.inventory_counts set counted = 20, counted_by = $2, justification = 'x' where session_id = $1`, [sid, U.manager])
  await db.query(`select ${s}.inventaire_soumettre($1, $2)`, [sid, U.manager])
  await db.query(`update ${s}.inventory_counts set recount = 19, recounted_by = $2 where session_id = $1`, [sid, U.admin])
  await expectRefus(db, N('inventaire : recompter puis valider seul refusé'), `select ${s}.inventaire_valider_session($1, $2)`, [sid, U.admin], 'autre personne')
  await expectOk(db, N('inventaire : validé par un troisième'), `select ${s}.inventaire_valider_session($1, $2)`, [sid, U.admin2])
  report(N('fonction fermée aux comptes de la société'), !(await val(db, `select has_function_privilege('authenticated', '${s}.ajustement_soumettre(uuid, jsonb, uuid, text)', 'execute')`)))
  report(N('aucun tiret long dans les textes de la base'), Number(await val(db, `select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('${s}', 'public') and prosrc ~ '[—–]'`)) === 0)
}
// one company only: no right in the other one
await db.query(`update public.profiles set company_access = array['10000000-0000-0000-0000-000000000001'::uuid] where id = $1`, [U.admin])
await expectRefus(db, 'Admin de la Guinée seulement : aucun ajustement à Singapour', `select geg_singapore.ajustement_soumettre($1, $2::jsonb, $3, null)`, [ids.geg_singapore.whA, JSON.stringify([{ product_id: ids.geg_singapore.pA, counted: 1, shown: 19, justification: 'test' }]), U.admin], 'Admin')
const p = await one(db, `select geg_guinee.ajustement_soumettre($1, $2::jsonb, $3, null) r`, [ids.geg_guinee.whB, JSON.stringify([{ product_id: ids.geg_guinee.pA, counted: 1, shown: 0, justification: 'trouvé' }]), U.admin2])
await expectRefus(db, 'Retour arrière refusé tant qu\'un ajustement attend', fs.readFileSync(RB, 'utf8'), [], 'à valider')
await db.query(`update geg_guinee.inventory_sessions set status = 'annule' where id = $1`, [p.r.session_id])
await db.exec(fs.readFileSync(RB, 'utf8'))
report('Retour arrière : fonction retirée, historique conservé', !(await val(db, `select to_regprocedure('geg_guinee.ajustement_soumettre(uuid, jsonb, uuid, text)')`)) && Number(await val(db, `select count(*) from geg_guinee.inventory_sessions`)) === 3)
await db.exec(fs.readFileSync(NEW, 'utf8'))
report('Réinstallation après retour arrière', true)
const ko = results.filter(r => !r.ok).length
console.log(`${results.length - ko}/${results.length}`)
process.exit(ko ? 1 : 0)
