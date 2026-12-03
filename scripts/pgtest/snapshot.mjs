// Builds the Dev structure once and saves it as a dump (PGlite dumpDataDir) for fast reuse by the tests.
import fs from 'node:fs'
import path from 'node:path'
import { buildDb } from './build_db.mjs'
const out = process.argv[2] || path.join(process.env.TEMP, 'pgl', 'base.tar.gz')
const db = await buildDb({ log: () => {} })
const blob = await db.dumpDataDir('gzip')
fs.writeFileSync(out, Buffer.from(await blob.arrayBuffer()))
console.log('snapshot', out, fs.statSync(out).size)
