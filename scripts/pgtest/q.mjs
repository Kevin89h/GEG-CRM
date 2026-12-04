// Runs SQL (file or inline) on a fresh copy of the snapshot (+ optional extra migration files). Prints rows as JSON.
// Usage: node scripts/pgtest/q.mjs "<sql>" [extra.sql ...]
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
const require = createRequire(path.join(process.env.TEMP, 'pgl', 'x.js'))
const { PGlite } = require('@electric-sql/pglite')
export async function openSnapshot(extra = []) {
  const buf = fs.readFileSync(process.env.PGL_BASE || path.join(process.env.TEMP, 'pgl', 'base.tar.gz'))
  const db = new PGlite({ loadDataDir: new Blob([buf]) })
  for (const f of extra) await db.exec(fs.readFileSync(f, 'utf8'))
  return db
}
if (process.argv[1].endsWith('q.mjs')) {
  const [sqlArg, ...extra] = process.argv.slice(2)
  const sql = fs.existsSync(sqlArg) ? fs.readFileSync(sqlArg, 'utf8') : sqlArg
  const db = await openSnapshot(extra)
  const res = await db.exec(sql)
  for (const r of res) if (r.rows.length) console.log(JSON.stringify(r.rows, null, 0))
}
