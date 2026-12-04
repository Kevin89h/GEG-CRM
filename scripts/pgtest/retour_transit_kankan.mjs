// Retour arrière sécurisé (04/12/2026) : un transfert en route est détecté par le contrôle préalable (PROD_RETOUR_00) et
// bloque le retour arrière ; une fois réceptionné, le retour arrière complet passe et le dépôt de Kankan, déjà utilisé,
// est CONSERVÉ avec son stock (PROD_16_ROLLBACK ne bloque plus). Usage : node scripts/pgtest/retour_transit_kankan.mjs
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { STUBS } from './build_db.mjs'
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..', '..')
const require = createRequire(path.join(process.env.PGLITE_DIR || path.join(process.env.TEMP, 'pgl'), 'x.js'))
const { PGlite } = require('@electric-sql/pglite')
const M = f => path.join(ROOT, 'supabase', 'migrations', f + '.sql'), R = f => path.join(ROOT, 'supabase', 'rollback', f + '_rollback.sql')
const D = f => path.join(ROOT, 'supabase', 'deploiement', f + '.sql')
const clean = sql => sql.replace(/^\s*create extension[^;]*;/gim, '').replace(/^\s*alter publication[^;]*;/gim, '').replace(/^\s*comment on extension[^;]*;/gim, '').replace(/extensions\.uuid_generate_v4\(\)/g, 'gen_random_uuid()')
const MIG = ['20261104120000_super_admin', '20261105120000_permissions_personnalisables', '20261106120000_permissions_e1_e5', '20261107120000_permissions_f1_f3']
const STOCK = ['20261124120000_stock_moteur_atomique', '20261125120000_anomalies_historiques_livraison']
const CH = ['20261204120000_chantier_stock_moteur', '20261204130000_chantier_stock_operations', '20261204140000_chantier_stock_alertes', '20261204150000_ajustements_sens_inconnu', '20261204160000_avoir_retour_lie_au_retour']
const DEPLOY = [...MIG.map(M), D('PROD_14_stock_prerequis'), ...STOCK.map(M), D('PROD_13_reclassement_catalogue'), ...CH.map(M), D('PROD_16_depot_kankan')]
const BACK = [D('PROD_16_depot_kankan_ROLLBACK'), ...[...CH].reverse().map(R), D('PROD_13_reclassement_catalogue_ROLLBACK'), ...[...STOCK].reverse().map(R), D('PROD_14_stock_prerequis_ROLLBACK'), ...[...MIG].reverse().map(R)]
const SIG = `select 'col' k, table_schema||'.'||table_name||'.'||column_name||':'||data_type||':'||coalesce(column_default,'')||':'||is_nullable v from information_schema.columns where table_schema in ('public','geg_guinee','geg_singapore')
 union all select 'fn', n.nspname||'.'||p.proname||'('||pg_get_function_identity_arguments(p.oid)||'):'||md5(pg_get_functiondef(p.oid))||':'||coalesce(array_to_string(p.proacl,','),'') from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('public','geg_guinee','geg_singapore') and p.prokind in ('f','p')
 union all select 'view', schemaname||'.'||viewname||':'||md5(definition) from pg_views where schemaname in ('public','geg_guinee','geg_singapore')
 union all select 'pol', schemaname||'.'||tablename||'.'||policyname||':'||cmd||':'||md5(coalesce(qual,'')||coalesce(with_check,''))||':'||roles::text from pg_policies where schemaname in ('public','geg_guinee','geg_singapore','storage')
 union all select 'grant', table_schema||'.'||table_name||':'||grantee||':'||privilege_type from information_schema.role_table_grants where table_schema in ('public','geg_guinee','geg_singapore')
 union all select 'trg', n.nspname||'.'||c.relname||'.'||t.tgname||':'||md5(pg_get_triggerdef(t.oid)) from pg_trigger t join pg_class c on c.oid=t.tgrelid join pg_namespace n on n.oid=c.relnamespace where not t.tgisinternal and n.nspname in ('public','geg_guinee','geg_singapore')
 union all select 'con', n.nspname||'.'||c.relname||'.'||co.conname||':'||md5(pg_get_constraintdef(co.oid)) from pg_constraint co join pg_class c on c.oid=co.conrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname in ('public','geg_guinee','geg_singapore')
 union all select 'idx', schemaname||'.'||indexname||':'||md5(indexdef) from pg_indexes where schemaname in ('public','geg_guinee','geg_singapore')`
const sig = async db => new Set((await db.query(SIG)).rows.map(r => r.k + ' ' + r.v))
const db = new PGlite()
await db.exec(STUBS)
for (const f of [path.join(ROOT, 'supabase', 'baseline', '20261027_structure_before_p0.sql'), M('20261027120000_p0_security')]) await db.exec(clean(fs.readFileSync(f, 'utf8')))
let ko = 0
const ok = (c, t, d = '') => { console.log(`${c ? 'OK' : 'KO'}  ${t}${d ? ' — ' + d : ''}`); if (!c) ko++ }
for (const f of DEPLOY) await db.exec(clean(fs.readFileSync(f, 'utf8')))
const one = async q => (await db.query(q)).rows[0]
const W = async n => (await one(`select id from geg_guinee.warehouses where name = '${n}'`))?.id
const lam = await W('Depot Lambanyi') ?? (await one(`insert into geg_guinee.warehouses (name, kind, is_active) values ('Depot Lambanyi', 'physical', true) returning id`)).id
const kan = await W('Depot Kankan')
const p = (await one(`insert into geg_guinee.products (name, product_type, is_active) values ('TEST RETOUR', 'storable', true) returning id`)).id
const t = (await one(`insert into geg_guinee.stock_transfers (from_warehouse_id, to_warehouse_id, status) values ('${lam}', '${kan}', 'in_transit') returning id`)).id
const ctl = fs.readFileSync(D('PROD_RETOUR_00_controle_prealable'), 'utf8').replace(/^begin transaction read only;/m, '').replace(/^rollback;/m, '')
let r = (await db.query(ctl)).rows
ok(/À TERMINER/.test(r[0].decision), 'contrôle préalable : transfert en route signalé', r[0].decision)
ok(r[1].resultat === 'jamais utilisé', 'contrôle préalable : Kankan jamais utilisé', r[1].resultat)
let refused = null
for (const f of BACK) { try { await db.exec(clean(fs.readFileSync(f, 'utf8'))) } catch (e) { refused = { f: path.basename(f), m: e.message }; await db.exec('rollback'); break } }
ok(refused && refused.f === 'PROD_16_depot_kankan_ROLLBACK.sql' && /en cours de route/.test(refused.m), 'retour arrière refusé dès le PREMIER script tant qu’un transfert est en route', refused?.f)
const still = await one(`select count(*)::int n from pg_proc where proname = 'transfert_receptionner'`)
ok(still.n > 0 && (await W('Depot Kankan')), 'rien n’a été retiré (moteur et Kankan toujours en place)')
// réception : le transfert est terminé, la marchandise est à Kankan
await db.exec(`update geg_guinee.stock_transfers set status = 'received' where id = '${t}';
  insert into geg_guinee.stock_moves (product_id, type, quantity, from_warehouse_id, to_warehouse_id) values ('${p}', 'transfer', 3, '${lam}', '${kan}');
  insert into geg_guinee.stock_levels (product_id, warehouse_id, quantity) values ('${p}', '${kan}', 3) on conflict (product_id, warehouse_id) do update set quantity = 3;`)
r = (await db.query(ctl)).rows
ok(r[0].decision === 'OK' && r[1].resultat === 'utilisé', 'contrôle préalable après réception : OK, Kankan utilisé', `${r[0].decision} / ${r[1].resultat}`)
let failed = null
for (const f of BACK) { try { await db.exec(clean(fs.readFileSync(f, 'utf8'))) } catch (e) { failed = path.basename(f) + ' : ' + e.message; break } }
ok(!failed, 'retour arrière complet exécuté jusqu\'au bout', failed ?? '13 scripts')
const k = await one(`select w.is_active, (select quantity from geg_guinee.stock_levels l where l.warehouse_id = w.id) q from geg_guinee.warehouses w where w.name = 'Depot Kankan'`)
ok(k && k.is_active && Number(k.q) === 3, 'Kankan conservé, actif, avec son stock de 3', JSON.stringify(k))
console.log(ko ? `${ko} échec(s)` : 'Tout est OK'); process.exit(ko ? 1 : 0)
