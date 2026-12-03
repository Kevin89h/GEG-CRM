// Local test database for the stock chantier (no Supabase access needed).
// Rebuilds the Dev structure in PGlite (WASM Postgres): baseline of 27/10/2026, then every dated migration after it,
// then optional extra SQL files given on the command line. Supabase-only objects (roles, auth, storage, extensions)
// are stubbed. Usage: node scripts/pgtest/build_db.mjs [extra.sql ...]   (PGLITE_DIR env: where PGlite is installed)
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..', '..')
const require = createRequire(path.join(process.env.PGLITE_DIR || path.join(process.env.TEMP, 'pgl'), 'x.js'))
const { PGlite } = require('@electric-sql/pglite')

export const STUBS = `
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin bypassrls; end if;
  if not exists (select 1 from pg_roles where rolname = 'supabase_admin') then create role supabase_admin nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticator') then create role authenticator nologin; end if;
end $$;
create schema if not exists extensions;
create schema if not exists auth;
create schema if not exists storage;
create table if not exists auth.users (id uuid primary key, email text, raw_user_meta_data jsonb, created_at timestamptz default now());
create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
create or replace function auth.role() returns text language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claim.role', true), ''), 'service_role') $$;
create or replace function auth.jwt() returns jsonb language sql stable as $$ select '{}'::jsonb $$;
create table if not exists storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[], owner uuid, created_at timestamptz default now(), updated_at timestamptz default now());
create table if not exists storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text, owner uuid, metadata jsonb, created_at timestamptz default now());
alter table storage.objects enable row level security;
create or replace function storage.foldername(name text) returns text[] language sql immutable as $f$ select (string_to_array(name, '/'))[1:greatest(array_length(string_to_array(name, '/'),1)-1,0)] $f$;
create or replace function storage.filename(name text) returns text language sql immutable as $f$ select (string_to_array(name, '/'))[array_length(string_to_array(name, '/'),1)] $f$;
create or replace function storage.extension(name text) returns text language sql immutable as $f$ select reverse(split_part(reverse(name), '.', 1)) $f$;
create or replace function extensions.uuid_generate_v4() returns uuid language sql as $$ select gen_random_uuid() $$;
create or replace function public.uuid_generate_v4() returns uuid language sql as $$ select gen_random_uuid() $$;
create or replace function extensions.gen_random_uuid() returns uuid language sql as $$ select pg_catalog.gen_random_uuid() $$;
`

// Supabase-specific statements that PGlite cannot run (extensions, publications, pg_cron...)
function clean(sql) {
  return sql
    .replace(/^\s*create extension[^;]*;/gim, '-- (extension stubbed)')
    .replace(/^\s*alter publication[^;]*;/gim, '-- (publication skipped)')
    .replace(/^\s*comment on extension[^;]*;/gim, '')
    .replace(/extensions\.uuid_generate_v4\(\)/g, 'gen_random_uuid()')
}

export function migrationFiles() {
  const dir = path.join(ROOT, 'supabase', 'migrations')
  return fs.readdirSync(dir).filter(f => /^2026(1027|1[01]\d\d|12\d\d)\d*_.*\.sql$/.test(f) && f >= '20261027').sort().map(f => path.join(dir, f))
}

export async function buildDb({ extra = [], log = console.log } = {}) {
  const db = new PGlite()
  await db.exec(STUBS)
  const files = [path.join(ROOT, 'supabase', 'baseline', '20261027_structure_before_p0.sql'), ...migrationFiles(), ...extra]
  for (const f of files) {
    try { await db.exec(clean(fs.readFileSync(f, 'utf8'))); log('OK  ' + path.basename(f)) }
    catch (e) { log('ERR ' + path.basename(f) + ' : ' + e.message); throw e }
  }
  return db
}

if (process.argv[1] && process.argv[1].endsWith('build_db.mjs')) {
  const extra = process.argv.slice(2)
  const db = await buildDb({ extra })
  const r = await db.query(`select table_schema, count(*)::int n from information_schema.tables where table_schema in ('public','geg_guinee','geg_singapore') group by 1 order by 1`)
  console.log(r.rows)
}
