// Similar articles shown while a sheet is being created: designation, reference, brand and range, viscosity, packaging.
// It warns, it never blocks alone: the server refuses true duplicates (catalog-identity.ts). Shared by client and server.
export function normalize(s: string | null | undefined): string {
  return (s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/(\d)\s*[- ]?\s*w\s*[- ]?\s*(\d)/g, "$1w$2")
    .replace(/(\d+(?:[.,]\d+)?)\s*(l|kg|ml|litres?)\b/g, (_, n, u) => `${n.replace(",", ".")}${u.startsWith("lit") ? "l" : u}`)
    .replace(/[^a-z0-9.+/]+/g, " ").trim()
}
/** Capacity written in a text (« 20l », « 180kg »), null when none */
export function capacityIn(s: string | null | undefined): string | null {
  const t = normalize(s), box = t.match(/\b(\d+) ?x ?(?:[a-z]+ )?(\d+(?:\.\d+)?(?:l|kg|ml))\b/)   // « Carton 12 x Bidon 1 L », « 12x1L »: never the same as 1 L
  return box ? `${box[1]}x${box[2]}` : t.match(/\b\d+(?:\.\d+)?(?:l|kg|ml)\b/)?.[0] ?? null
}
const viscosity = (s: string) => normalize(s).match(/\b\d{1,2}w\d{2,3}\b/)?.[0] ?? null
const STOP = new Set(["de", "du", "la", "le", "les", "et", "pour", "en"])
const tokens = (s: string) => normalize(s).split(" ").filter(t => t.length > 1 && !STOP.has(t))

// A different brand, or a different range of the same brand, is a DISTINCT product (catalogue rule of 10/11/2026)
const BRANDS = ["geg", "gpn", "total", "totalenergies", "shell", "fuchs", "petronas", "mobil", "castrol", "eurotec", "eurotect", "elf", "eni", "cobra", "continental",
  "double road", "doubleroad", "triangle", "luxxan", "joyroad", "michelin", "bridgestone", "goodyear", "weichai", "toyota", "caterpillar"]
const RANGES = ["carter ep", "carter xep", "carter", "rubia", "rimula", "helix", "tellus", "omala", "spirax", "renolin", "titan",
  "reductor", "compressor", "diesel extra", "diesel premium", "extra", "premium", "atf", "gear", "hydraulic", "hydraulique", "antifreeze", "sf12+", "sf12"]
const has = (text: string, list: string[]) => { const n = ` ${normalize(text)} `; return list.find(x => n.includes(` ${x} `)) ?? null }
const ALIAS: Record<string, string> = { doubleroad: "double road", totalenergies: "total", eurotect: "eurotec" }
const brandOf = (text: string, field?: string | null) => { const b = normalize(field) || has(text, BRANDS); return b ? ALIAS[b] ?? b : null }

export interface CatalogItem { id: string; code: string | null; name: string; brand: string | null; reference: string | null; packaging: string | null; type: string; category: string | null; grade?: string | null; active: boolean }
export interface Similar extends CatalogItem { score: number; reasons: string[]; distinct: boolean }

export function similarItems(q: { name: string; brand?: string; packaging?: string | null; grade?: string | null }, items: CatalogItem[], limit = 12): Similar[] {
  const words = tokens(q.name)
  if (normalize(q.name).length < 2 || !words.length) return []
  const visc = viscosity(q.grade ?? "") ?? viscosity(q.name), pack = capacityIn(q.packaging) ?? capacityIn(q.name), brand = brandOf(q.name, q.brand), range = has(q.name, RANGES)
  return items.map(it => {
    const text = [it.name, it.reference, it.code].filter(Boolean).join(" "), t = tokens(text), set = new Set(t), reasons: string[] = []
    const common = words.filter(w => set.has(w) || t.some(x => x.length > 3 && w.length > 3 && (x.startsWith(w) || w.startsWith(x))))
    let score = common.length / words.length, distinct = false
    if (common.length) reasons.push(`mots communs : ${common.join(", ")}`)
    const differ = (what: string, theirs: string) => { distinct = true; reasons.push(`${what} (${theirs.toUpperCase()})`) }
    const b = brandOf(it.name, it.brand), g = has(text, RANGES), v = viscosity(it.grade ?? "") ?? viscosity(text), p = capacityIn(it.packaging) ?? capacityIn(it.name)
    if (brand && b) { if (brand === b) { score += 0.1; reasons.push("même marque") } else { score -= 0.3; differ("autre marque", b) } }
    if (range && g && range !== g) { score -= 0.2; differ("autre gamme", g) }
    if (visc && v) { if (visc === v) { score += 0.3; reasons.push(`même viscosité ${v.toUpperCase()}`) } else { score -= 0.3; differ("autre viscosité", v) } }
    if (pack && p) { if (pack === p) { score += 0.2; reasons.push("même contenance") } else differ("autre conditionnement", p) }
    return { ...it, score, reasons, distinct }
  }).filter(c => c.score >= 0.34).sort((a, b) => Number(a.distinct) - Number(b.distinct) || b.score - a.score).slice(0, limit)
}
