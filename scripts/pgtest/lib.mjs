// Shared helpers for the stock chantier database tests (PGlite, local copy of the Dev structure).
import fs from 'node:fs'
import path from 'node:path'
import { openSnapshot } from './q.mjs'

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..', '..')
export const MIGRATIONS = fs.readdirSync(path.join(ROOT, 'supabase', 'migrations'))
  .filter(f => f >= '20261204' && f.endsWith('.sql')).sort().map(f => path.join(ROOT, 'supabase', 'migrations', f))

export const results = []
export function report(name, ok, detail = '') {
  results.push({ name, ok, detail })
  console.log(`${ok ? 'OK ' : 'KO '} ${name}${detail ? ' — ' + detail : ''}`)
}

export async function newDb() {
  const db = await openSnapshot(MIGRATIONS)
  return db
}

export const S = 'geg_guinee'
export const U = {
  admin: '00000000-0000-0000-0000-00000000000a', admin2: '00000000-0000-0000-0000-00000000000b',
  manager: '00000000-0000-0000-0000-00000000000c', commercial: '00000000-0000-0000-0000-00000000000d',
  superadmin: '00000000-0000-0000-0000-00000000000e',
}

export async function one(db, sql, params = []) {
  const r = await db.query(sql, params)
  return r.rows[0]
}
export async function val(db, sql, params = []) {
  const r = await one(db, sql, params)
  return r ? Object.values(r)[0] : undefined
}

/** Runs fn; expects a refusal (exception). Rolls back through a savepoint so the db stays usable. */
export async function expectRefus(db, name, sql, params = [], match = null) {
  await db.exec('savepoint t')
  try {
    await db.query(sql, params)
    await db.exec('rollback to savepoint t')
    report(name, false, 'accepté alors qu\'il devait être refusé')
  } catch (e) {
    await db.exec('rollback to savepoint t')
    const ok = !match || new RegExp(match, 'i').test(e.message)
    report(name, ok, ok ? 'refusé : ' + e.message.slice(0, 140) : 'mauvais refus : ' + e.message)
  }
}
export async function expectOk(db, name, sql, params = []) {
  await db.exec('savepoint t')
  try {
    const r = await db.query(sql, params)
    await db.exec('release savepoint t')
    report(name, true)
    return r.rows
  } catch (e) {
    await db.exec('rollback to savepoint t')
    report(name, false, e.message.slice(0, 300))
    return null
  }
}

/** A drum: from the referential when it exists (20261231120000), else an ordinary unit */
export async function unit(db, s) {
  return await val(db, `select id from ${s}.units where name = 'Fût 200 L'`) ?? await val(db, `insert into ${s}.units (name) values ('Fût') returning id`)
}

/** Since 20270103120000 every new sheet needs a category: tests that are not about the catalogue get one that accepts everything. */
export async function categorieDefaut(db) {
  for (const s of ['geg_guinee', 'geg_singapore']) {
    if (!await val(db, `select 1 from information_schema.columns where table_schema = $1 and table_name = 'product_categories' and column_name = 'product_types'`, [s])) continue
    const id = await val(db, `insert into ${s}.product_categories (name, product_types) select 'Catégorie des tests', array['storable','consumable','service','discount']
      where not exists (select 1 from ${s}.product_categories where name = 'Catégorie des tests') returning id`)
    if (id) await db.exec(`alter table ${s}.products alter column category_id set default '${id}'`)
  }
}

/** Seed: companies, users with roles, units, products, warehouses, a customer. Returns ids. */
export async function seed(db) {
  await db.exec('begin')
  await categorieDefaut(db)
  await db.exec(`
    insert into public.companies (id, name, schema_name, is_active) values
      ('10000000-0000-0000-0000-000000000001', 'GEG Guinée', 'geg_guinee', true),
      ('10000000-0000-0000-0000-000000000002', 'GEG Singapour', 'geg_singapore', true)
    on conflict do nothing;
  `)
  for (const [k, id] of Object.entries(U)) {
    const role = { admin: 'admin', admin2: 'admin', manager: 'manager', commercial: 'sales_rep', superadmin: 'super_admin' }[k]
    await db.query(`insert into auth.users (id, email) values ($1, $2) on conflict do nothing`, [id, k + '@test.local'])
    await db.query(`insert into public.profiles (id, email, full_name, role, company_access, is_blocked)
      values ($1, $2, $3, $4, array['10000000-0000-0000-0000-000000000001'::uuid, '10000000-0000-0000-0000-000000000002'::uuid], false)
      on conflict (id) do update set role = excluded.role, company_access = excluded.company_access`, [id, k + '@test.local', 'Test ' + k, role])
  }
  const ids = {}
  for (const s of ['geg_guinee', 'geg_singapore']) {
    const o = {}
    o.unit = await unit(db, s)
    o.client = await val(db, `insert into ${s}.accounts (name) values ('TEST Client') returning id`)
    o.client2 = await val(db, `insert into ${s}.accounts (name) values ('TEST Client 2') returning id`)
    o.whA = await val(db, `insert into ${s}.warehouses (name, is_active, kind) values ('Dépôt A', true, 'physical') returning id`)
    o.whB = await val(db, `insert into ${s}.warehouses (name, is_active, kind) values ('Dépôt B', true, 'physical') returning id`)
    const prod = async (code, name, type = 'storable') => val(db,
      `insert into ${s}.products (name, product_type, is_active, product_code, unit_id, packaging, packaging_status, sell_price, buy_price)
       values ($1, $2, true, $3, $4, '200 L', 'valide', 1000, 600) returning id`, [name, type, code, o.unit])
    o.pA = await prod('PRD-T001', 'Huile test A')
    o.pB = await prod('PRD-T002', 'Huile test B')
    o.pS = await prod('PRD-T003', 'Transport test', 'service')
    ids[s] = o
  }
  await db.exec('commit')
  return ids
}

export async function stockIn(db, s, product, wh, qty, user = U.admin) {
  return db.query(`select ${s}.stock_appliquer('in', $1, null, $2, $3, $4, 'test', 'Entrée de test')`, [product, wh, qty, user])
}
export async function stockAt(db, s, product, wh) {
  return Number(await val(db, `select coalesce(sum(quantity),0) from ${s}.stock_levels where product_id = $1 and warehouse_id = $2`, [product, wh]))
}
export async function dispo(db, s, product) {
  return one(db, `select * from ${s}.stock_disponibilite where product_id = $1`, [product])
}

let n = 0
export async function quote(db, s, ids, lines, account = ids.client) {
  const id = await val(db, `insert into ${s}.sales_orders (number, status, account_id, currency) values ($1, 'draft', $2, 'GNF') returning id`, ['DEV-T' + (++n), account])
  const lids = []
  let pos = 0
  for (const [product, qty] of lines) {
    lids.push(await val(db, `insert into ${s}.sales_order_lines (order_id, product_id, description, quantity, unit_price, position, line_type, unit_id)
      values ($1, $2, 'ligne', $3, 1000, $4, 'product', $5) returning id`, [id, product, qty, pos++, ids.unit]))
  }
  return { id, lids }
}
export async function invoice(db, s, ids, lines, { orderId = null, orderLines = [], account = ids.client, number = null } = {}) {
  const id = await val(db, `insert into ${s}.invoices (number, status, account_id, currency, order_id, issue_date) values ($1, 'draft', $2, 'GNF', $3, current_date) returning id`,
    [number ?? 'FAC-T' + (++n), account, orderId])
  const lids = []
  let pos = 0
  for (const [i, [product, qty]] of lines.entries()) {
    lids.push(await val(db, `insert into ${s}.invoice_lines (invoice_id, product_id, description, quantity, unit_price, position, line_type, order_line_id)
      values ($1, $2, 'ligne', $3, 1000, $4, 'product', $5) returning id`, [id, product, qty, pos++, orderLines[i] ?? null]))
  }
  return { id, lids }
}
