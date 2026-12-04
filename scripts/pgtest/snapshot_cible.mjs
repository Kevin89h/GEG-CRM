// Version ciblée du chantier stock : structure de PRODUCTION reconstituée (base du 27/10 + P0), puis uniquement les
// migrations retenues pour le déploiement ciblé, dans l'ordre de production : permissions (20261104 à 20261107),
// PROD_14 (prérequis du lot stock), 20261124, 20261125. Les 3 migrations du chantier (20261204…) sont appliquées
// ensuite par chaque suite de tests. Usage : node scripts/pgtest/snapshot_cible.mjs [sortie.tar.gz]
// puis PGL_BASE=<sortie> node scripts/pgtest/tests_X.mjs
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { STUBS } from './build_db.mjs'

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..', '..')
const require = createRequire(path.join(process.env.PGLITE_DIR || path.join(process.env.TEMP, 'pgl'), 'x.js'))
const { PGlite } = require('@electric-sql/pglite')
const M = f => path.join(ROOT, 'supabase', 'migrations', f)
export const ORDRE_CIBLE = [
  path.join(ROOT, 'supabase', 'baseline', '20261027_structure_before_p0.sql'),
  M('20261027120000_p0_security.sql'),
  M('20261104120000_super_admin.sql'), M('20261105120000_permissions_personnalisables.sql'),
  M('20261106120000_permissions_e1_e5.sql'), M('20261107120000_permissions_f1_f3.sql'),
  path.join(ROOT, 'supabase', 'deploiement', 'PROD_14_stock_prerequis.sql'),
  M('20261124120000_stock_moteur_atomique.sql'), M('20261125120000_anomalies_historiques_livraison.sql'),
]
const clean = sql => sql.replace(/^\s*create extension[^;]*;/gim, '-- (extension stubbed)')
  .replace(/^\s*alter publication[^;]*;/gim, '-- (publication skipped)').replace(/^\s*comment on extension[^;]*;/gim, '')
  .replace(/extensions\.uuid_generate_v4\(\)/g, 'gen_random_uuid()')
const out = process.argv[2] || path.join(process.env.TEMP, 'pgl', 'base_cible.tar.gz')
const db = new PGlite()
await db.exec(STUBS)
for (const f of ORDRE_CIBLE) {
  try { await db.exec(clean(fs.readFileSync(f, 'utf8'))); console.log('OK  ' + path.basename(f)) }
  catch (e) { console.log('ERR ' + path.basename(f) + ' : ' + e.message); process.exit(1) }
}
const blob = await db.dumpDataDir('gzip')
fs.writeFileSync(out, Buffer.from(await blob.arrayBuffer()))
console.log('snapshot', out, fs.statSync(out).size)
