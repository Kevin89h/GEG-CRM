// Identity of a catalogue sheet (A4, A6, M5 — GEG 24/11/2026; single referential, GEG 30/12/2026). Server only.
// One sheet = one product / brand / packaging / type. 20 L and 208 L are two sheets.
// - packaging: one entry of the referential (units with a type), mandatory for goods, checked again by the database;
// - a TRUE duplicate (same type, designation, brand and packaging) is refused, on creation AND modification. Nothing is merged.
// - an OLDER sheet keeps its former packaging text until a person chooses the right one: nothing is converted.
import { fetchAll, joinOne } from "@/lib/fetch-all"
import { capacityIn, normalize } from "@/lib/similar-items"
import { sortPackagings, type Packaging } from "@/lib/packaging"

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = { from: (t: string) => any }

export const PRODUCT_TYPES = ["storable", "consumable", "service", "discount"] as const
export const PHYSICAL_TYPES = ["storable", "consumable"]
// production role model: admin / manager / sales_rep (super_admin kept for the general deployment)
export const MANAGER_ROLES = ["manager", "admin", "super_admin"]

export const loadCategories = (db: Db) => fetchAll<{ id: string; name: string }>(() => db.from("product_categories").select("id, name").is("merged_into", null).eq("is_active", true).order("name").order("id"))
/** Packagings of the referential: the active ones, or all of them for the settings */
export async function loadPackagings(db: Db, all = false): Promise<Packaging[]> {
  const rows = await fetchAll<Packaging>(() => { const q = db.from("units").select("id, name, kind, capacity, measure, is_active").not("kind", "is", null); return (all ? q : q.eq("is_active", true)).order("id") })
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
    fetchAll<Sheet>(() => db.from("products").select("id, name, product_type, brand, packaging, packaging_other, unit_id, product_code, unit:units!products_unit_id_fkey(name, kind)").order("id")),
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
