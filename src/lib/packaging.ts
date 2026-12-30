// The single packaging referential (GEG 30/12/2026): container, number of units, capacity of one unit and its measure
// (« Fût 208 L », « Carton 12 x 1 L », « Carton 24 unités »). The label is built by the database (trigger catalogue_regles_conditionnement);
// packagingLabel below only previews it. Nothing is ever converted from one packaging to another. Shared by client and server.
const ORDER = ["bidon", "fut", "seau", "bouteille", "cartouche", "carton", "sac", "ibc", "piece", "vrac"]

export interface Packaging { id: string; name: string; kind: string; capacity: number | null; measure: string | null; unit_count: number | null; is_active: boolean }

/** Preview of the automatic label, null while a field is missing or invalid */
export function packagingLabel(p: { kind: string; kindName?: string; count: string; capacity: string | null; measure: string | null }): string | null {
  if (!p.kindName) return null
  if (p.kind === "piece") return p.kindName
  if (p.kind === "vrac") return p.measure ? `${p.kindName} ${p.measure}` : null
  const count = Number(p.count || 1)
  if (!Number.isInteger(count) || count < 1) return null
  if (p.measure === "pcs") return count > 1 ? `${p.kindName} ${count} unités` : null
  return p.capacity ? `${p.kindName} ${count > 1 ? `${count} x ` : ""}${p.capacity}` : null
}

const rank = (k: string | null) => { const i = ORDER.indexOf(k ?? ""); return i < 0 ? ORDER.length : i }
const order = (p: Packaging) => rank(p.kind) * 1e12 + (p.unit_count ?? 0) * 1e8 + Number(p.capacity ?? 0) * ({ L: 1000, kg: 1000, t: 1e6 }[p.measure ?? ""] ?? 1)
export const sortPackagings = <T extends Packaging>(list: T[]) => [...list].sort((a, b) => order(a) - order(b) || a.name.localeCompare(b.name, "fr"))
