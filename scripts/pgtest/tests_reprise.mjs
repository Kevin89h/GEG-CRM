// Existing data before the chantier (Dev / production case): the migrations start from the stock already held.
import fs from 'node:fs'
import { openSnapshot } from './q.mjs'
import { MIGRATIONS, val, report, results, U } from './lib.mjs'

const db = await openSnapshot()
const S = 'geg_guinee'
await db.query(`insert into auth.users (id, email) values ($1, 'admin@test.local')`, [U.admin])
await db.query(`insert into public.companies (id, name, schema_name, is_active) values ('10000000-0000-0000-0000-000000000001', 'GEG Guinée', 'geg_guinee', true) on conflict do nothing`)
await db.query(`insert into public.profiles (id, email, full_name, role, company_access, is_blocked) values ($1, 'admin@test.local', 'Admin', 'admin', array['10000000-0000-0000-0000-000000000001'::uuid], false) on conflict (id) do update set role = 'admin', company_access = excluded.company_access`, [U.admin])
const unit = await val(db, `insert into ${S}.units (name) values ('Fût') returning id`)
const wh = await val(db, `insert into ${S}.warehouses (name, is_active, kind) values ('Siguiri', true, 'physical') returning id`)
const p = await val(db, `insert into ${S}.products (name, product_type, is_active, product_code, unit_id, packaging, packaging_status) values ('Huile existante', 'storable', true, 'PRD-X1', $1, '200 L', 'valide') returning id`, [unit])
await db.query(`insert into ${S}.stock_levels (product_id, warehouse_id, quantity) values ($1, $2, 7)`, [p, wh])
for (const f of MIGRATIONS) await db.exec(fs.readFileSync(f, 'utf8'))
let v = (await db.query(`select * from ${S}.stock_valuation where product_id = $1`, [p])).rows[0]
report('Reprise : le CUMP part du stock déjà détenu (7), non valorisé', v && Number(v.quantity) === 7 && Number(v.quantity_valued) === 0 && v.unit_cost === null, JSON.stringify(v))
await db.query(`select ${S}.stock_appliquer('out', $1, $2, null, 2, $3, null, 'Sortie de test')`, [p, wh, U.admin])
v = (await db.query(`select * from ${S}.stock_valuation where product_id = $1`, [p])).rows[0]
report('Reprise : une sortie diminue la quantité suivie (7 → 5)', Number(v.quantity) === 5, JSON.stringify(v))
await db.query(`select ${S}.cump_initialiser($1, 1000, 'Inventaire valorisé du 31/12', $2)`, [p, U.admin])
v = (await db.query(`select * from ${S}.stock_valuation where product_id = $1`, [p])).rows[0]
report('Reprise : valorisation initiale validée par un Admin', Number(v.quantity_valued) === 5 && Number(v.unit_cost) === 1000, JSON.stringify(v))
const ko = results.filter(r => !r.ok)
console.log(`\n${results.length - ko.length}/${results.length} OK`)
process.exit(ko.length ? 1 : 0)
