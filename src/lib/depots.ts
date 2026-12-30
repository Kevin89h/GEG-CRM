// One way to name a storage place on every screen and document (recette parcours 1, REC-019 / REC-062). The recorded
// name is never changed here: "Depot X" and "X" are both read "Dépôt X". Isolation areas and the direct delivery
// flow are not depots and keep their own wording.
export const depotLabel = (name: string | null | undefined, kind: string | null | undefined = "physical"): string => {
  const n = (name ?? "").trim()
  if (!n) return "-"
  const fixed = n.replace(/^(d[ée]p[ôo]t|entrep[ôo]t)\s+/i, "Dépôt ")
  if (kind === "direct") return "Livraison directe au client"
  if (kind === "isolated") return fixed.replace(/\s[\u2014\u2013]\s/g, " - ")
  return /^(Dépôt|Magasin)\b/i.test(fixed) ? fixed : `Dépôt ${fixed}`
}

/** Where the depot is, without the word "Dépôt": « Lambanyi (Conakry) », « Siguiri ». Only what is recorded, nothing guessed. */
export const depotPlace = (name: string, city: string | null | undefined): string => {
  const place = depotLabel(name).replace(/^Dépôt\s+/, ""), c = (city ?? "").trim()
  const same = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
  return c && !same(place).includes(same(c)) ? `${place} (${c})` : place
}

export interface Depot { id: string; name: string; kind: string; is_active: boolean }
/** Applies the label to rows read from "warehouses". */
export const labelDepots = <T extends { name: string; kind?: string | null }>(rows: T[]): T[] => rows.map(r => ({ ...r, name: depotLabel(r.name, r.kind) }))
