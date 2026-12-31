// Identity of a catalogue sheet (A4, A6, M5 — GEG 24/11/2026; single referential, GEG 30/12/2026). Server only.
// One sheet = one product / brand / packaging / type. 20 L and 208 L are two sheets.
// - packaging: one entry of the referential (units with a type), mandatory for goods, checked again by the database;
// - a TRUE duplicate (same type, designation, brand and packaging) is refused, on creation AND modification. Nothing is merged.
// - an OLDER sheet keeps its former packaging text until a person chooses the right one: nothing is converted.
import { fetchAll, joinOne } from "@/lib/fetch-all"
import { capacityIn, normalize } from "@/lib/similar-items"
import { sortPackagings, type Packaging } from "@/lib/packaging"
import { sortValues, type CatalogLists, type CatalogValue, type Category } from "@/lib/catalog-refs"

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = { from: (t: string) => any }

export const PRODUCT_TYPES = ["storable", "consumable", "service", "discount"] as const
export const PHYSICAL_TYPES = ["storable", "consumable"]
export const MANAGER_ROLES = ["manager", "admin", "super_admin"]

export const PACKAGING_COLS = "id, name, kind, capacity, measure, unit_count, is_active"
export const VALUE_COLS = "id, list, name, cle, label, capacity, measure, family, factor, is_active"
export const CATEGORY_COLS = "id, name, parent_id, product_types, grade_list, grade_required, grade_exempt, sub_required, is_active"
/** Categories and sub-categories: the active ones, or all of them for the settings */
export const loadCategories = (db: Db, all = false) => fetchAll<Category>(() => { const q = db.from("product_categories").select(CATEGORY_COLS).is("merged_into", null); return (all ? q : q.eq("is_active", true)).order("name").order("id") })
export const loadValues = (db: Db, all = false) => fetchAll<CatalogValue>(() => { const q = db.from("catalog_values").select(VALUE_COLS); return (all ? q : q.eq("is_active", true)).order("name").order("id") })
/** Every controlled list a person chooses from on a sheet */
export async function loadLists(db: Db): Promise<CatalogLists> {
  const [categories, values] = await Promise.all([loadCategories(db), loadValues(db)])
  const names = (l: string) => sortValues(values.filter(v => v.list === l)).map(v => v.name)
  return { categories: categories.filter(c => !c.parent_id || categories.some(p => p.id === c.parent_id)), brands: names("marque"), grades: { sae: names("sae"), sae_trans: names("sae_trans"), iso_vg: names("iso_vg"), nlgi: names("nlgi") } }
}
/** Packagings of the referential: the active ones, or all of them for the settings */
export async function loadPackagings(db: Db, all = false): Promise<Packaging[]> {
  const rows = await fetchAll<Packaging>(() => { const q = db.from("units").select(PACKAGING_COLS).not("kind", "is", null); return (all ? q : q.eq("is_active", true)).order("id") })
  return sortPackagings(rows)
}

export interface SheetIdentity { name: string; product_type: string; brand?: string | null; unit_id?: string | null; packaging?: string | null; packaging_other?: string | null }
type Sheet = SheetIdentity & { id: string; product_code: string | null; unit: { name: string; kind: string | null } | { name: string; kind: string | null }[] | null }

const text = (s: SheetIdentity) => (s.packaging === "Autre" ? s.packaging_other : s.packaging)
/** Capacity of a sheet: its packaging, else its designation */
const capacity = (s: SheetIdentity) => capacityIn(text(s)) ?? capacityIn(s.name) ?? ""

/** The existing sheet that is a true duplicate of this identity, or null (excludeId: the sheet being modified) */
export async function findDuplicate(db: Db, s: SheetIdentity, excludeId?: string): Promise<{ id: string; label: string } | null> {
  const name = normalize(s.name)
  if (!name) return null
  const [rows, { data: chosen }] = await Promise.all([
    fetchAll<Sheet>(() => db.from("products").select("id, name, product_type, brand, packaging, packaging_other, unit_id, product_code, unit:units!products_unit_id_fkey(name, kind)").is("merged_into", null).order("id")),
    s.unit_id ? db.from("units").select("name, kind").eq("id", s.unit_id).maybeSingle() : Promise.resolve({ data: null }),
  ])
  const mine: SheetIdentity = chosen?.kind ? { ...s, packaging: chosen.name } : s
  const same = (p: Sheet) => {
    if (!PHYSICAL_TYPES.includes(s.product_type)) return true
    if (chosen?.kind && joinOne(p.unit)?.kind) return p.unit_id === s.unit_id
    // an older sheet has no type of packaging: the same capacity is enough to refuse
    return capacity(p) === capacity(mine) && ((p.packaging && mine.packaging) || !p.unit_id || !s.unit_id || p.unit_id === s.unit_id || !!chosen?.kind)
  }
  const hit = rows.find(p => p.id !== excludeId && normalize(p.name) === name && (p.product_type ?? "storable") === s.product_type && normalize(p.brand) === normalize(s.brand) && same(p))
  return hit ? { id: hit.id, label: `${hit.product_code ? hit.product_code + " " : ""}${hit.name}` } : null
}

export function duplicateMessage(d: { label: string }) {
  return `Doublon refusé : la fiche « ${d.label} » a déjà la même désignation, la même marque, le même conditionnement et le même type. ` +
    "Utilisez cette fiche, ou modifiez ce qui distingue réellement le nouvel article (marque, conditionnement ou type)."
}
