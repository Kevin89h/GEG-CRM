// Retour arrière APRÈS les régularisations P1 (consigne GEG du 23/12/2026).
// 1. historique saisi dans la structure de production actuelle ; 2. déploiement complet du lot ;
// 3. régularisations P1 par les fonctions du moteur (registre, BL brouillons, livraison régularisée, avoir d'annulation,
//    double sortie corrigée par inventaire, prestation avec stock) ; 4. retour arrière complet ;
// 5. toutes les lignes de toutes les tables sont comparées ; 6. écritures de l'ancien code ; 7. redéploiement.
// PROD_03 (rôles de comptes nominatifs) n'est pas joué ici : il ne touche ni au stock ni aux documents.
// Usage : node scripts/pgtest/retour_apres_p1.mjs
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

let ko = 0, nb = 0
const ok = (c, t, d = '') => { nb++; console.log(`${c ? 'OK' : 'KO'}  ${t}${d ? ' — ' + d : ''}`); if (!c) ko++ }
const db = new PGlite()
const run = async f => db.exec(clean(fs.readFileSync(f, 'utf8')))
const val = async (q, p = []) => { const r = (await db.query(q, p)).rows[0]; return r ? Object.values(r)[0] : undefined }
const refus = async (q, p = []) => { try { await db.query(q, p); return null } catch (e) { return e.message } }
await db.exec(STUBS)
await run(path.join(ROOT, 'supabase', 'baseline', '20261027_structure_before_p0.sql'))
await run(M('20261027120000_p0_security'))

// ---------------------------------------------------------------------------------------------------- 1. historique
const S = 'geg_guinee', A1 = '00000000-0000-0000-0000-00000000000a', A2 = '00000000-0000-0000-0000-00000000000b'
await db.query(`insert into public.companies (id, name, schema_name, is_active) values ('10000000-0000-0000-0000-000000000001', 'GEG Guinée', 'geg_guinee', true) on conflict do nothing`)
for (const [id, m] of [[A1, 'a1'], [A2, 'a2']]) {
  await db.query(`insert into auth.users (id, email) values ($1, $2) on conflict do nothing`, [id, m + '@test.local'])
  await db.query(`insert into public.profiles (id, email, full_name, role, company_access) values ($1, $2, $2, 'admin', array['10000000-0000-0000-0000-000000000001'::uuid])
    on conflict (id) do update set role = 'admin', company_access = excluded.company_access`, [id, m + '@test.local'])
}
const client = await val(`insert into ${S}.accounts (name) values ('TEST P1') returning id`)
const wh = await val(`insert into ${S}.warehouses (name, is_active) values ('Depot Lambanyi', true) returning id`)
const prod = async (name, type = 'storable', stock = 0) => {
  const id = await val(`insert into ${S}.products (name, product_type, is_active) values ($1, $2, true) returning id`, [name, type])
  if (stock) await db.query(`insert into ${S}.stock_levels (product_id, warehouse_id, quantity) values ($1, $2, $3)`, [id, wh, stock])
  return id
}
const P = { reg: await prod('P1 registre', 'storable', 5), bl: await prod('P1 BL brouillon', 'storable', 10), ann: await prod('P1 BL a annuler', 'storable', 10),
  liv: await prod('P1 livraison regularisee', 'storable', 8), avo: await prod('P1 avoir annulation', 'storable', 2), dbl: await prod('P1 double sortie', 'storable', 4), svc: await prod('P1 prestation avec stock', 'service', 3) }
const fac = async (num, p, q) => {
  const id = await val(`insert into ${S}.invoices (number, status, account_id, currency, issue_date) values ($1, 'paid', $2, 'GNF', '2026-08-01') returning id`, [num, client])
  return [id, await val(`insert into ${S}.invoice_lines (invoice_id, product_id, description, quantity, unit_price, position) values ($1, $2, 'ligne', $3, 1000, 0) returning id`, [id, p, q])]
}
const bl = async (num, inv, p, q, status) => {
  const id = await val(`insert into ${S}.delivery_notes (number, invoice_id, account_id, status) values ($1, $2, $3, $4) returning id`, [num, inv, client, status])
  await db.query(`insert into ${S}.delivery_note_lines (delivery_note_id, product_id, description, quantity, position) values ($1, $2, 'ligne', $3, 0)`, [id, p, q])
  return id
}
const F = { reg: await fac('H-REG', P.reg, 12), bl: await fac('H-BL', P.bl, 4), ann: await fac('H-ANN', P.ann, 3), liv: await fac('H-LIV', P.liv, 6), avo: await fac('H-AVO', P.avo, 5), dbl: await fac('H-DBL', P.dbl, 2) }
const B = { bl: await bl('BL-H-1', F.bl[0], P.bl, 4, 'draft'), ann: await bl('BL-H-2', F.ann[0], P.ann, 3, 'draft'), d1: await bl('BL-H-3', F.dbl[0], P.dbl, 2, 'delivered') }
await db.query(`insert into ${S}.stock_moves (type, product_id, from_warehouse_id, quantity, notes) values ('out', $1, $2, 2, 'Livraison devis'), ('out', $1, $2, 2, 'Livraison facture')`, [P.dbl, wh])

// -------------------------------------------------------------------------------------------------- 2. déploiement
for (const f of DEPLOY) { try { await run(f) } catch (e) { ok(false, 'déploiement ' + path.basename(f), e.message); process.exit(1) } }
ok(true, 'déploiement complet sur une base contenant de l’historique', DEPLOY.length + ' scripts')
const dispo = async p => Number(await val(`select disponibilite_commerciale from ${S}.stock_disponibilite where product_id = $1`, [p]))
const dispoCols = (await db.query(`select column_name from information_schema.columns where table_schema = $1 and table_name = 'stock_disponibilite'`, [S])).rows.map(r => r.column_name)
if (!dispoCols.includes('disponibilite_commerciale')) { console.log('colonnes de stock_disponibilite :', dispoCols.join(', ')); process.exit(1) }
ok(await dispo(P.reg) === -7, 'avant P1 : référence bloquée (5 en stock, 12 facturés non livrés)', String(await dispo(P.reg)))

// ------------------------------------------------------------------------------------------- 3. régularisations P1
const p15 = fs.readFileSync(D('PROD_15_registre_anomalies_MODELE'), 'utf8')
  .replace('  (null, null);', `  ('${F.reg[1]}', 'Marchandise partie avant l''inventaire (test)');`).replace('v_validator uuid := null', `v_validator uuid := '${A1}'`)
await db.exec(p15)
ok(await dispo(P.reg) === 5, 'C2 registre : la référence redevient disponible, stock inchangé', String(await dispo(P.reg)))
const lignes = async (dn) => JSON.stringify((await db.query(`select id, quantity from ${S}.delivery_note_lines where delivery_note_id = $1`, [dn])).rows.map(l => ({ id: l.id, quantity: Number(l.quantity), warehouse_id: wh })))
await db.query(`select ${S}.livraison_confirmer($1, $2::jsonb, $3)`, [B.bl, await lignes(B.bl), A1])
await db.query(`update ${S}.delivery_notes set status = 'cancelled' where id = $1`, [B.ann])
const prep = await val(`select ${S}.livraison_preparer($1, 'BL-H-LIV', $2)`, [F.liv[0], A1])
await db.query(`select ${S}.livraison_confirmer($1, $2::jsonb, $3)`, [prep.id, await lignes(prep.id), A1])
const avr = await val(`insert into ${S}.invoices (number, status, account_id, currency, issue_date, credit_kind, credit_of) values ('AVR-TEST-1', 'draft', $1, 'GNF', current_date, 'annulation', $2) returning id`, [client, F.avo[0]])
await db.query(`insert into ${S}.invoice_lines (invoice_id, product_id, description, quantity, unit_price, position, credit_of_line) values ($1, $2, 'ligne', -5, 1000, 0, $3)`, [avr, P.avo, F.avo[1]])
await db.query(`update ${S}.invoices set status = 'sent' where id = $1`, [avr])
ok(await dispo(P.avo) === 2, 'C2 avoir d’annulation : plus rien à livrer, 2 disponibles', String(await dispo(P.avo)))
const inv = (await val(`select ${S}.inventaire_ouvrir($1, 'intermediaire', 'partiel', $2::uuid[], $3, 'Double sortie')`, [wh, [P.dbl], A1])).session_id
await db.query(`update ${S}.inventory_counts set counted = 6, counted_by = $2, justification = 'Double sortie BL-H-3' where session_id = $1`, [inv, A1])
await db.query(`select ${S}.inventaire_soumettre($1, $2)`, [inv, A1])
await db.query(`select ${S}.inventaire_valider_session($1, $2)`, [inv, A2])
const svcRefus = await refus(`select ${S}.stock_appliquer('out', $1, $2, null, 3, $3, 'x', 'x')`, [P.svc, wh, A1])
ok(/pas une marchandise/.test(svcRefus ?? ''), 'C7 prestation : la sortie manuelle est refusée (à traiter par bon de sortie interne)')
const ci = await val(`insert into ${S}.internal_consumptions (warehouse_id, reason, beneficiary_type, beneficiary, responsible_user) values ($1, 'Régularisation : prestation avec stock', 'service', 'Régularisation', $2) returning id`, [wh, A1])
await db.query(`insert into ${S}.internal_consumption_lines (consumption_id, product_id, quantity) values ($1, $2, 3)`, [ci, P.svc])
await db.query(`select ${S}.consommation_valider($1, $2)`, [ci, A1])
const niveaux = async () => { const o = {}; for (const [k, p] of Object.entries(P)) o[k] = Number(await val(`select coalesce(sum(quantity), 0) from ${S}.stock_levels where product_id = $1`, [p])); return JSON.stringify(o) }
const attendu = JSON.stringify({ reg: 5, bl: 6, ann: 10, liv: 2, avo: 2, dbl: 6, svc: 0 })
ok(await niveaux() === attendu, 'stock après P1 conforme', await niveaux())
const ctl = fs.readFileSync(D('PROD_RETOUR_00_controle_prealable'), 'utf8').replace(/^begin transaction read only;/m, '').replace(/^rollback;/m, '')
ok((await db.query(ctl)).rows[0].decision === 'OK', 'contrôle préalable au retour arrière : OK après les P1')

// ----------------------------------------------------------------------------- 4 et 5. retour arrière, comparaison
const photo = async () => {
  const t = (await db.query(`select table_schema s, table_name t from information_schema.tables where table_type = 'BASE TABLE' and table_schema in ('geg_guinee', 'geg_singapore') order by 1, 2`)).rows, o = {}
  for (const { s, t: n } of t) o[s + '.' + n] = (await db.query(`select to_jsonb(x)::text j from ${s}."${n}" x order by 1`)).rows.map(r => r.j)
  return o
}
const avant = await photo()
let echec = null
for (const f of BACK) { try { await run(f) } catch (e) { echec = path.basename(f) + ' : ' + e.message; await db.exec('rollback'); break } }
ok(!echec, 'retour arrière complet exécuté jusqu’au bout après les P1', echec ?? BACK.length + ' scripts')
const apres = await photo(), ecarts = [], TECH = ['geg_guinee.document_counters', 'geg_singapore.document_counters']
for (const [t, l] of Object.entries(avant)) {
  if (!apres[t]) { if (l.length && !TECH.includes(t)) ecarts.push(`${t} supprimée avec ${l.length} ligne(s)`); continue }
  const b = new Set(apres[t]), perdues = l.filter(x => !b.has(x))
  if (perdues.length || l.length !== apres[t].length) ecarts.push(`${t} : ${perdues.length} ligne(s) différente(s) : ${perdues.map(x => (x.match(/"name": ?"([^"]*)"/) || [])[1] ?? '?').join(', ')}`)
}
const attendus = ecarts.filter(e => /\.warehouses : /.test(e) && /Livraison directe/i.test(e) || /warehouses.*Kankan/.test(e))
const total = Object.values(avant).reduce((n, l) => n + l.length, 0)
console.log('    écarts constatés :', ecarts.join(' | ') || 'aucun')
ok(ecarts.length === attendus.length, `aucune donnée métier perdue ni modifiée (${total} lignes comparées)`, `${attendus.length} écart(s) prévu(s) : emplacements techniques`)
ok(await niveaux() === attendu, 'stock identique à celui d’après les P1', await niveaux())
ok(Number(await val(`select count(*) from ${S}.delivery_history_anomalies`)) === 1, 'registre des anomalies conservé')
ok(Number(await val(`select count(*) from ${S}.stock_documents`)) >= 3, 'registre des documents conservé', String(await val(`select count(*) from ${S}.stock_documents`)) + ' documents')
const orphelins = Number(await val(`select count(*) from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace where not t.tgisinternal and n.nspname in ('geg_guinee', 'geg_singapore') and pg_get_triggerdef(t.oid) ~ '(stock_|document_rules|audit_row|controle_achat)'`))
ok(orphelins === 0, 'plus aucun déclencheur du chantier actif', String(orphelins))
const fuites = (await db.query(`select table_name from information_schema.role_table_grants where grantee in ('anon', 'authenticated') and table_schema = $1 and privilege_type = 'SELECT' and table_name in ('delivery_history_anomalies', 'stock_documents', 'stock_cost_history', 'stock_valuation', 'inventory_sessions', 'inventory_counts', 'internal_consumptions')
  and not exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = table_schema and c.relname = table_name and c.relrowsecurity)`, [S])).rows
ok(fuites.length === 0, 'tables conservées : aucune lisible sans contrôle d’accès', fuites.map(r => r.table_name).join(', '))

// ------------------------------------------------------------------------- 6. l'ancien code continue de travailler
const vieux = await refus(`insert into ${S}.stock_moves (type, product_id, from_warehouse_id, quantity, notes) values ('out', $1, $2, 1, 'Livraison BL ancien code')`, [P.bl, wh])
  ?? await refus(`insert into ${S}.stock_levels (product_id, warehouse_id, quantity) values ($1, $2, 5) on conflict (product_id, warehouse_id) do update set quantity = excluded.quantity`, [P.bl, wh])
  ?? await refus(`insert into ${S}.stock_moves (type, product_id, to_warehouse_id, quantity, notes) values ('adjustment', $1, $2, 1, 'Inventaire : 5 → 6')`, [P.bl, wh])
  ?? await refus(`insert into ${S}.invoices (number, status, account_id, currency) values ('ANC-1', 'draft', $1, 'GNF')`, [client])
  ?? await refus(`insert into ${S}.invoice_lines (invoice_id, product_id, description, quantity, unit_price, position) select id, $1, 'x', 1, 1000, 0 from ${S}.invoices where number = 'ANC-1'`, [P.bl])
  ?? await refus(`update ${S}.invoices set status = 'sent' where number = 'ANC-1'`)
  ?? await refus(`insert into ${S}.delivery_notes (number, invoice_id, account_id, status) select 'BL-ANC', id, $1, 'draft' from ${S}.invoices where number = 'ANC-1'`, [client])
  ?? await refus(`update ${S}.delivery_notes set status = 'delivered' where number = 'BL-ANC'`)
ok(!vieux, 'ancienne version : inventaire, sortie, facture et livraison s’enregistrent normalement', vieux ?? '')

// ---------------------------------------------------------------------------------------------- 7. redéploiement
let re = null
for (const f of DEPLOY) { try { await run(f) } catch (e) { re = path.basename(f) + ' : ' + e.message; await db.exec('rollback'); break } }
ok(!re, 'redéploiement possible après ce retour arrière', re ?? '')
if (!re) {
  ok(await dispo(P.reg) === 5 && await dispo(P.avo) === 2, 'après redéploiement : les régularisations P1 sont toujours prises en compte', `registre ${await dispo(P.reg)}, avoir ${await dispo(P.avo)}`)
}
console.log(`\n${nb - ko}/${nb} OK`); process.exit(ko ? 1 : 0)
