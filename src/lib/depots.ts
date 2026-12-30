// One way to name a storage place on every screen and document (recette parcours 1, REC-019 / REC-062). The recorded
// name is never changed here: "Depot X" and "X" are both read "Dépôt X". Isolation areas and the direct delivery
// flow are not depots and keep their own wording.
export const depotLabel = (name: string | null | undefined, kind: string | null | undefined = "physical"): string => {
  const n = (name ?? "").trim()
  if (!n) return "—"
  const fixed = n.replace(/^(d[ée]p[ôo]t|entrep[ôo]t)\s+/i, "Dépôt ")
  if (kind === "direct") return "Livraison directe au client"
  if (kind === "isolated") return fixed
  return /^(Dépôt|Magasin)\b/i.test(fixed) ? fixed : `Dépôt ${fixed}`
}

export interface Depot { id: string; name: string; kind: string; is_active: boolean }
/** Applies the label to rows read from "warehouses". */
export const labelDepots = <T extends { name: string; kind?: string | null }>(rows: T[]): T[] => rows.map(r => ({ ...r, name: depotLabel(r.name, r.kind) }))
