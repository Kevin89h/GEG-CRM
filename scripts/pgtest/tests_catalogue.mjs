// Catalogue (migration 20261231120000) : un référentiel de conditionnements, un référentiel de catégories, doublons, droits, reprise sans conversion.
import fs from 'node:fs'
import path from 'node:path'
import { openSnapshot } from './q.mjs'
import { MIGRATIONS, seed, expectRefus, expectOk, report, results, val, one, U } from './lib.mjs'

const NEW = MIGRATIONS.find(f => f.includes('20261231120000'))
const RB = path.join(path.dirname(NEW), '..', 'rollback', path.basename(NEW).replace('.sql', '_rollback.sql'))
const SCHEMAS = ['geg_guinee', 'geg_singapore']

// ------------------------------------------------------------------ données existantes : rien n'est converti
{
  const db = await openSnapshot(MIGRATIONS.filter(f => f < NEW)); await seed(db)
  const old = {}
  for (const s of SCHEMAS) {
    const u = await val(db, `insert into ${s}.units (name, type) values ('1000 L', 'volume') returning id`)
    await db.query(`insert into ${s}.units (name, type) values ('20 L', 'unit'), ('20 L', 'volume')`)
    const keep = await val(db, `insert into ${s}.product_categories (name, color) values ('Graisses', 'blue') returning id`)
    const gone = await val(db, `insert into ${s}.product_categories (name, color, merged_into) values ('Graisse', 'blue', $1) returning id`, [keep])
    const p = await val(db, `insert into ${s}.products (name, product_code, product_type, unit_id, packaging, packaging_status, category_id) values ('ANCIENNE', 'PRD-A1', 'storable', $1, '20 L', 'valide', $2) returning id`, [u, keep])
    const n = await val(db, `insert into ${s}.products (name, product_code, product_type) values ('SANS RIEN', 'PRD-A2', 'storable') returning id`)
    old[s] = { u, keep, gone, p, n }
  }
  const snap = async () => JSON.stringify((await Promise.all(SCHEMAS.map(s => db.query(`select (to_jsonb(p) - 'updated_at')::text j from ${s}.products p order by id`)))).map(r => r.rows))
  const before = await snap()
  await db.exec('begin')
  await db.exec(fs.readFileSync(NEW, 'utf8'))
  report('Reprise : aucune fiche modifiée par l\'installation', before === await snap())
  for (const s of SCHEMAS) {
    const o = old[s]
    await expectOk(db, `${s} : ancienne fiche toujours modifiable (nom, prix) sans choisir de conditionnement`, `update ${s}.products set name = 'ANCIENNE BIS', sell_price = 5 where id = $1`, [o.p])
    await expectOk(db, `${s} : fiche sans conditionnement toujours modifiable`, `update ${s}.products set brand = 'X' where id = $1`, [o.n])
    await expectRefus(db, `${s} : ancienne unité « 1000 L » refusée comme conditionnement d'une fiche`, `update ${s}.products set unit_id = $2 where id = $1`, [o.n, o.u], 'Conditionnement obligatoire')
    await expectOk(db, `${s} : validation manuelle, « 20 L » devient « Bidon 20 L »`, `update ${s}.products set unit_id = (select id from ${s}.units where name = 'Bidon 20 L') where id = $1`, [o.p])
    report(`${s} : libellé repris du référentiel`, await val(db, `select packaging from ${s}.products where id = $1`, [o.p]) === 'Bidon 20 L')
    await db.query(`update ${s}.products set category_id = $2 where id = $1`, [o.n, o.gone])
    report(`${s} : une fiche rattachée à « Graisse » rejoint « Graisses »`, await val(db, `select category_id from ${s}.products where id = $1`, [o.n]) === o.keep)
  }
  await db.exec(fs.readFileSync(RB, 'utf8'))
  const back = await one(db, `select packaging, packaging_other from geg_guinee.products where id = $1`, [old.geg_guinee.p])
  report('Retour arrière : fiche validée conservée avec son libellé', back.packaging === 'Autre' && back.packaging_other === 'Bidon 20 L')
  await db.exec(fs.readFileSync(NEW, 'utf8'))
  report('Réinstallation après retour arrière', true)
  await db.exec('commit')
}

const db = await openSnapshot(MIGRATIONS), ids = await seed(db)
await db.exec('begin')
for (const s of SCHEMAS) {
  const add = (k, c, m) => [`insert into ${s}.units (name, type, kind, capacity, measure) values ('texte libre', 'unit', $1, $2, $3) returning name`, [k, c, m]]
  const label = async (k, c, m) => val(db, ...add(k, c, m))
  await db.query(`insert into ${s}.catalog_values (list, name, capacity, measure) values ('contenance', '', 25.5, 'kg'), ('contenance', '', 300, 'g'), ('contenance', '', 1, 't'), ('contenance', '', 1200, 'L')`)
  report(`${s} : liste de départ sans doublon`, Number(await val(db, `select count(*) from ${s}.units where kind is not null`)) === 22)
  for (const [k, c, m, want] of [['carton', 12, 'pcs', 'Carton 12 unités'], ['seau', 20, 'L', 'Seau 20 L'], ['sac', '25.50', 'kg', 'Sac 25,5 kg'], ['cartouche', 300, 'g', 'Cartouche 300 g'], ['fut', 1, 't', 'Fût 1 t'], ['vrac', 99, 'g', 'Vrac g'], ['ibc', 1200, 'L', 'IBC 1200 L']]) {
    const got = await label(k, c, m); report(`${s} : libellé automatique « ${want} », texte saisi ignoré`, got === want, got)
  }
  await expectRefus(db, `${s} : doublon exact refusé (Bidon 20 L)`, ...add('bidon', 20, 'L'), 'Doublon refusé.*Bidon 20 L')
  await expectRefus(db, `${s} : doublon par équivalence refusé (Bidon 20000 mL)`, ...add('bidon', 20000, 'mL'), 'Doublon refusé.*Bidon 20 L')
  await expectRefus(db, `${s} : doublon par équivalence refusé (Bouteille 0,5 L)`, ...add('bouteille', '0.5', 'L'), 'Bouteille 500 mL')
  await expectRefus(db, `${s} : deuxième « Pièce » refusée, contenance ignorée`, ...add('piece', 5, 'kg'), 'Pièce')
  await expectRefus(db, `${s} : contenance nulle refusée`, ...add('bidon', 0, 'L'), 'positif')
  await expectRefus(db, `${s} : contenance négative refusée`, ...add('bidon', -5, 'L'), 'positif')
  await expectRefus(db, `${s} : contenance absente refusée`, ...add('bidon', null, 'L'), 'positif')
  await expectRefus(db, `${s} : type hors liste refusé`, ...add('caisse', 5, 'L'), 'inconnu')
  await expectRefus(db, `${s} : unité hors liste refusée`, ...add('bidon', 5, 'gal'), 'unité de mesure')
  await expectRefus(db, `${s} : vrac en pièces refusé`, ...add('vrac', null, 'pcs'), 'vrac')
  await expectRefus(db, `${s} : 12,5 pièces refusé`, ...add('carton', '12.5', 'pcs'), 'entier')
  await expectRefus(db, `${s} : ancienne saisie libre refusée`, `insert into ${s}.units (name, type) values ('Fût 180 kg', 'unit')`, [], 'se crée avec un type')
  await expectRefus(db, `${s} : libellé non modifiable`, `update ${s}.units set name = 'Autre chose' where name = 'Bidon 20 L'`, [], 'ne se modifie pas')
  await expectRefus(db, `${s} : suppression refusée`, `delete from ${s}.units where name = 'Bidon 20 L'`, [], 'ne se supprime pas')
  await expectOk(db, `${s} : désactivation acceptée`, `update ${s}.units set is_active = false where name = 'Bidon 10 L'`)
  await expectRefus(db, `${s} : recréer un conditionnement désactivé est refusé`, ...add('bidon', 10, 'L'), 'réactivez')

  // fiches
  const u = n => val(db, `select id from ${s}.units where name = $1`, [n])
  const sheet = (unit, pack = null, type = 'storable', code = 'PRD-C' + Math.random()) => [`insert into ${s}.products (name, product_type, product_code, unit_id, packaging) values ('F', $1, $2, $3, $4) returning packaging`, [type, code, unit, pack]]
  await expectRefus(db, `${s} : marchandise sans conditionnement refusée`, ...sheet(null), 'Conditionnement obligatoire')
  await expectRefus(db, `${s} : texte de conditionnement sans référentiel refusé`, ...sheet(null, '20 L'), 'Conditionnement obligatoire')
  await expectRefus(db, `${s} : conditionnement désactivé refusé`, ...sheet(await u('Bidon 10 L')), 'désactivé')
  report(`${s} : libellé de la fiche imposé par le référentiel`, await val(db, ...sheet(await u('Fût 208 L'), 'n\'importe quoi')) === 'Fût 208 L')
  report(`${s} : une prestation n'a pas de conditionnement`, await val(db, ...sheet(null, '20 L', 'service')) === null)

  // catégories
  const cat = n => [`insert into ${s}.product_categories (name) values ($1) returning id`, [n]]
  await db.query(...cat('Filtres à huile'))
  for (const n of ['filtre a huile', 'FILTRES  À HUILES', ' Filtre-à-huile ']) await expectRefus(db, `${s} : catégorie « ${n} » refusée comme doublon`, ...cat(n), 'Doublon refusé')
  await expectRefus(db, `${s} : catégorie vide refusée`, ...cat('   '), 'nom')
  const c2 = await val(db, ...cat('Pièces moteur'))
  await expectRefus(db, `${s} : renommer vers une catégorie existante refusé`, `update ${s}.product_categories set name = 'filtre à huile' where id = $1`, [c2], 'Doublon refusé')
  await expectOk(db, `${s} : corriger l'orthographe acceptée`, `update ${s}.product_categories set name = 'Pièce moteur' where id = $1`, [c2])
  await expectRefus(db, `${s} : suppression d'une catégorie refusée`, `delete from ${s}.product_categories where id = $1`, [c2], 'ne se supprime pas')
  await db.query(`update ${s}.product_categories set is_active = false where id = $1`, [c2])
  await expectRefus(db, `${s} : catégorie désactivée refusée sur une fiche`, `update ${s}.products set category_id = $2 where id = $1`, [ids[s].pB, c2], 'désactivée')

  // droits : seuls Admin et Super admin
  for (const [k, ok] of [['admin', true], ['superadmin', true], ['manager', false], ['commercial', false]])
    report(`${s} : ${k} ${ok ? 'gère' : 'ne gère pas'} les référentiels`, (await val(db, `select 'catalogue.referentiels' = any (public.effective_permissions($1, $2))`, [U[k], s])) === ok)
  report(`${s} : règles d'écriture directe posées`, Number(await val(db, `select count(*) from pg_policies where schemaname = $1 and tablename in ('units', 'product_categories') and policyname in ('perm_insert', 'perm_update') and permissive = 'RESTRICTIVE' and coalesce(qual, '') || coalesce(with_check, '') like '%catalogue.referentiels%'`, [s])) === 4)
}
report('Droit réservé au rôle, jamais accordé par exception', (await val(db, `select customizable from public.permission_catalog where key = 'catalogue.referentiels'`)) === false)
const ko = results.filter(r => !r.ok)
console.log(`\n${results.length - ko.length}/${results.length} OK`)
process.exit(ko.length ? 1 : 0)
