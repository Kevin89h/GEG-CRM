// Rollback test: structure before the chantier == structure after migrations + rollbacks (data kept), then re-deploy.
import fs from 'node:fs'
import path from 'node:path'
import { openSnapshot } from './q.mjs'
import { MIGRATIONS, seed, S, U, val, report, results, stockIn } from './lib.mjs'

const ROOT = path.resolve(path.dirname(MIGRATIONS[0]), '..', '..')
const RB = ['20270105120000_consommable_non_suivi_rollback.sql', '20270104120000_fusion_double_validation_rollback.sql', '20270103120000_catalogue_structure_rollback.sql', '20270102120000_ajustements_de_stock_rollback.sql', '20261231120000_catalogue_referentiels_rollback.sql', '20261230120000_parcours2_vente_rollback.sql', '20261229180000_recette_p1_cloture_rollback.sql', '20261229120000_recette_p1_decisions_rollback.sql', '20261223120000_achats_verrou_contractuel_rollback.sql', '20261204160000_avoir_retour_lie_au_retour_rollback.sql', '20261204150000_ajustements_sens_inconnu_rollback.sql', '20261204140000_chantier_stock_alertes_rollback.sql', '20261204130000_chantier_stock_operations_rollback.sql', '20261204120000_chantier_stock_moteur_rollback.sql']
  .map(f => path.join(ROOT, 'supabase', 'rollback', f))

const fingerprint = async (db) => {
  const q = async (sql) => JSON.stringify((await db.query(sql)).rows)
  return {
    policies: await q(`select schemaname, tablename, policyname, cmd, roles::text, qual, with_check from pg_policies where tablename in ('stock_levels', 'stock_moves') order by 1, 2, 3`),
    grants: await q(`select grantee, table_schema, table_name, privilege_type from information_schema.role_table_grants where grantee in ('anon', 'authenticated') and table_name in ('stock_levels', 'stock_moves') order by 1, 2, 3`),
    triggers: await q(`select event_object_schema, event_object_table, trigger_name from information_schema.triggers where event_object_schema in ('geg_guinee', 'geg_singapore') group by 1, 2, 3 order by 1, 2, 3`),
    views: await q(`select schemaname, viewname, md5(definition) from pg_views where schemaname in ('geg_guinee', 'geg_singapore') order by 1, 2`),
    functions: await q(`select n.nspname, p.proname, pg_get_function_identity_arguments(p.oid) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('geg_guinee', 'geg_singapore', 'public') order by 1, 2, 3`),
    constraints: await q(`select conrelid::regclass::text, conname, pg_get_constraintdef(oid) from pg_constraint where connamespace in ('geg_guinee'::regnamespace, 'geg_singapore'::regnamespace) and conname in ('warehouses_kind_check') order by 1, 2`),
    permissions: await q(`select key, module, sort, customizable, grantable_to_sales_rep from public.permission_catalog order by 1`),
    role_permissions: await q(`select role, permission_key from public.role_permissions order by 1, 2`),
  }
}

const db = await openSnapshot()
const before = await fingerprint(db)
for (const f of MIGRATIONS) await db.exec(fs.readFileSync(f, 'utf8'))
const ids = await seed(db)
const g = ids[S]
await stockIn(db, S, g.pA, g.whA, 10)
// un document validé (consommation interne) et un transfert en cours de route
const ci = await val(db, `insert into ${S}.internal_consumptions (warehouse_id, reason, beneficiary_type, beneficiary, responsible_user) values ($1, 'x', 'service', 'Atelier', $2) returning id`, [g.whA, U.manager])
await db.query(`insert into ${S}.internal_consumption_lines (consumption_id, product_id, quantity) values ($1, $2, 1)`, [ci, g.pA])
await db.query(`select ${S}.consommation_valider($1, $2)`, [ci, U.manager])
const t = await val(db, `insert into ${S}.stock_transfers (from_warehouse_id, to_warehouse_id, created_by) values ($1, $2, $3) returning id`, [g.whA, g.whB, U.manager])
const tl = await val(db, `insert into ${S}.stock_transfer_lines (transfer_id, product_id, quantity) values ($1, $2, 2) returning id`, [t, g.pA])
await db.query(`select ${S}.transfert_expedier($1, $2)`, [t, U.manager])

for (const r of RB.slice(0, -1)) await db.exec(fs.readFileSync(r, 'utf8'))
try { await db.exec(fs.readFileSync(RB.at(-1), 'utf8')); report('Retour arrière refusé tant qu\'un transfert est en route', false) }
catch (e) { await db.exec('rollback'); report('Retour arrière refusé tant qu\'un transfert est en route', /en cours de route/.test(e.message), e.message.slice(0, 120)) }
// le transfert est réceptionné : le retour arrière 1/3 est possible. Les fonctions 2/3 étant retirées, on réceptionne avec le moteur 1/3.
await db.query(`select ${S}.transfert_receptionner($1, $2::jsonb, $3, true)`, [t, JSON.stringify([{ line_id: tl, quantity: 2 }]), U.manager])
await db.exec(fs.readFileSync(RB.at(-1), 'utf8'))
const after = await fingerprint(db)
for (const k of Object.keys(before)) report(`Retour arrière : ${k} identiques à l'état d'avant le chantier`, before[k] === after[k],
  before[k] === after[k] ? '' : `avant ${before[k].length} c., après ${after[k].length} c.`)
report('Retour arrière : bon de sortie interne validé conservé', Number(await val(db, `select count(*) from ${S}.internal_consumptions where status = 'valide'`)) === 1)
report('Retour arrière : bon de transfert conservé', Number(await val(db, `select count(*) from ${S}.stock_transfers`)) === 1)
report('Retour arrière : stock inchangé (10 − 1 consommé ; 2 transférés en B)',
  Number(await val(db, `select sum(quantity) from ${S}.stock_levels where product_id = $1`, [g.pA])) === 9)
// redéploiement
try { for (const f of MIGRATIONS) await db.exec(fs.readFileSync(f, 'utf8')); report('Redéploiement après retour arrière', true) }
catch (e) { report('Redéploiement après retour arrière', false, e.message.slice(0, 200)) }

const ko = results.filter(r => !r.ok)
console.log(`\n${results.length - ko.length}/${results.length} OK`)
process.exit(ko.length ? 1 : 0)
