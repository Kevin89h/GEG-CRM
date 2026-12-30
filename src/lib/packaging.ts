// The single packaging referential (GEG 30/12/2026): type + capacity + unit of measure. The label is built by the database
// (trigger catalogue_regles_conditionnement); packagingLabel below only previews it. Shared by client and server.
export const PACKAGING_KINDS = [
  { value: "bidon", label: "Bidon" }, { value: "fut", label: "Fût" }, { value: "seau", label: "Seau" }, { value: "bouteille", label: "Bouteille" }, { value: "cartouche", label: "Cartouche" },
  { value: "carton", label: "Carton" }, { value: "sac", label: "Sac" }, { value: "ibc", label: "IBC" }, { value: "piece", label: "Pièce" }, { value: "vrac", label: "Vrac" },
] as const
export const MEASURES = ["mL", "L", "g", "kg", "t", "pcs"] as const

export interface Packaging { id: string; name: string; kind: string; capacity: number | null; measure: string | null; is_active: boolean }
export const needsCapacity = (kind: string) => kind !== "piece" && kind !== "vrac"
export const measuresOf = (kind: string) => (kind === "vrac" ? MEASURES.filter(m => m !== "pcs") : MEASURES)

/** Preview of the automatic label, null while a field is missing or invalid */
export function packagingLabel(kind: string, capacity: string, measure: string): string | null {
  const word = PACKAGING_KINDS.find(k => k.value === kind)?.label
  if (!word) return null
  if (kind === "piece") return word
  if (!(measuresOf(kind) as readonly string[]).includes(measure)) return null
  if (kind === "vrac") return `${word} ${measure}`
  const n = Number(capacity.replace(",", "."))
  return capacity.trim() && n > 0 && Number.isFinite(n) ? `${word} ${String(n).replace(".", ",")} ${measure}` : null
}

const order = (p: Packaging) => PACKAGING_KINDS.findIndex(k => k.value === p.kind) * 1e9 + Number(p.capacity ?? 0) * ({ L: 1000, kg: 1000, t: 1e6 }[p.measure ?? ""] ?? 1)
export const sortPackagings = <T extends Packaging>(list: T[]) => [...list].sort((a, b) => order(a) - order(b) || a.name.localeCompare(b.name, "fr"))
