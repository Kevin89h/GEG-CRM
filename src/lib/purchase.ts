// Purchase orders: shared vocabulary of the screens, the PDF, the exports and the API (recette parcours 1, 23/12/2026).
// No server-only import: used on both sides.

/** What the user sees. The database keeps its finer statuses (confirmed, ordered, in_transit): all are "Commandée". */
export type PurchaseStage = "draft" | "ordered" | "partial" | "received" | "cancelled"

export const purchaseStage = (status: string): PurchaseStage =>
  status === "draft" || status === "sent" ? "draft"
    : status === "partial" ? "partial" : status === "received" ? "received" : status === "cancelled" ? "cancelled" : "ordered"

export const STAGE_LABEL: Record<PurchaseStage, string> = {
  draft: "Brouillon", ordered: "Commandée", partial: "Partiellement réceptionnée", received: "Réceptionnée", cancelled: "Annulée",
}
export const STAGES: PurchaseStage[] = ["draft", "ordered", "partial", "received"]
/** Statuses from which the stock engine accepts a reception */
export const OPEN_STATUSES = ["confirmed", "ordered", "in_transit", "partial"]

export const COST_TYPES: { value: string; label: string }[] = [
  { value: "transport_maritime", label: "Fret" },
  { value: "transport_routier", label: "Transport routier" },
  { value: "douane", label: "Droits et frais de douane" },
  { value: "transport_entrepot", label: "Transport jusqu'au dépôt" },
  { value: "dechargement", label: "Déchargement / manutention" },
  { value: "assurance", label: "Assurance" },
  { value: "tva_avance", label: "Avance de TVA" },
  { value: "autre", label: "Autre frais" },
]
export const costLabel = (type: string) => COST_TYPES.find(c => c.value === type)?.label ?? type
/** AR-6: paid, but never part of the stock cost (same list as the database function cout_approche) */
export const EXCLUDED_COSTS = ["assurance", "tva_avance"]

export const INCOTERMS: { value: string; label: string; covers: string[] }[] = [
  { value: "EXW", label: "EXW — départ usine", covers: [] },
  { value: "FOB", label: "FOB — chargé au port de départ", covers: [] },
  { value: "CFR", label: "CFR — fret compris", covers: ["transport_maritime"] },
  { value: "CIF", label: "CIF — fret et assurance compris", covers: ["transport_maritime", "assurance"] },
  { value: "DDP", label: "DDP — rendu, droits acquittés", covers: ["transport_maritime", "assurance", "douane", "transport_routier", "transport_entrepot"] },
]

export type TaxRegime = "a_preciser" | "sans_taxe" | "recuperable" | "non_recuperable"
export const TAX_REGIMES: { value: TaxRegime; label: string }[] = [
  { value: "a_preciser", label: "À préciser" },
  { value: "sans_taxe", label: "Sans taxe (exonéré / hors champ)" },
  { value: "recuperable", label: "Taxe récupérable" },
  { value: "non_recuperable", label: "Taxe non récupérable" },
]

/** A fee already inside the unit price: kept for information, never added again to the cost. */
export interface IncludedCost { type: string; label: string; amount: number | null }

/** Terms of the order that have no column of their own: last "terms" event of the order (history kept, never overwritten). */
export interface PurchaseTerms {
  supplier_reference: string | null
  payment_due: string | null
  tax_regime: TaxRegime
  tax_rate: number | null
  included_costs: IncludedCost[]
  /** ids of purchase_costs invoiced by the supplier itself (the others are invoiced by third parties) */
  supplier_cost_ids: string[]
}
export const EMPTY_TERMS: PurchaseTerms = {
  supplier_reference: null, payment_due: null, tax_regime: "a_preciser", tax_rate: null, included_costs: [], supplier_cost_ids: [],
}

export function readTerms(payload: unknown): PurchaseTerms {
  const p = (payload && typeof payload === "object" ? payload : {}) as Partial<PurchaseTerms>
  return {
    supplier_reference: typeof p.supplier_reference === "string" ? p.supplier_reference.trim().slice(0, 120) || null : null,
    payment_due: typeof p.payment_due === "string" && /^\d{4}-\d{2}-\d{2}$/.test(p.payment_due) ? p.payment_due : null,
    tax_regime: TAX_REGIMES.some(t => t.value === p.tax_regime) ? p.tax_regime as TaxRegime : "a_preciser",
    tax_rate: p.tax_rate == null || !Number.isFinite(Number(p.tax_rate)) ? null : Number(p.tax_rate),
    included_costs: (Array.isArray(p.included_costs) ? p.included_costs : []).slice(0, 20)
      .filter(c => COST_TYPES.some(t => t.value === c?.type))
      .map(c => ({ type: c.type, label: String(c.label ?? costLabel(c.type)).slice(0, 120), amount: c.amount == null || !(Number(c.amount) >= 0) ? null : Number(c.amount) })),
    supplier_cost_ids: (Array.isArray(p.supplier_cost_ids) ? p.supplier_cost_ids : []).filter(x => typeof x === "string"),
  }
}

/** Tax is computed only when a taxable regime AND a rate were entered: no rate is ever supposed. */
export const taxRateOf = (t: PurchaseTerms): number | null =>
  t.tax_regime === "sans_taxe" ? 0 : t.tax_regime === "a_preciser" ? null : t.tax_rate

/** Amounts of an order, in its currency. Costs in another currency are listed but not mixed in. */
export function purchaseAmounts(o: { discountPct: number; currency: string }, lines: { quantity: number; price: number }[],
  costs: { id: string; type: string; amount: number; currency: string | null }[], terms: PurchaseTerms) {
  const goods = lines.reduce((s, l) => s + l.quantity * l.price, 0)
  const discount = goods * (o.discountPct || 0) / 100
  const same = costs.filter(c => (c.currency ?? o.currency) === o.currency)
  const bySupplier = same.filter(c => terms.supplier_cost_ids.includes(c.id)).reduce((s, c) => s + c.amount, 0)
  const byThird = same.filter(c => !terms.supplier_cost_ids.includes(c.id)).reduce((s, c) => s + c.amount, 0)
  const inCost = same.filter(c => !EXCLUDED_COSTS.includes(c.type)).reduce((s, c) => s + c.amount, 0)
  const excluded = same.filter(c => EXCLUDED_COSTS.includes(c.type)).reduce((s, c) => s + c.amount, 0)
  const ht = goods - discount + bySupplier
  const rate = taxRateOf(terms)
  const tax = rate == null ? null : ht * rate / 100
  return { goods, discount, net: goods - discount, bySupplier, byThird, inCost, excluded, ht, rate, tax, ttc: tax == null ? null : ht + tax,
    stockCost: goods - discount + inCost, otherCurrency: costs.length - same.length }
}

/** Fees added on top of the price although the Incoterm normally includes them: to be confirmed, never corrected alone. */
export function incotermWarnings(incoterm: string | null, addedTypes: string[]): string[] {
  const inc = INCOTERMS.find(i => i.value === incoterm)
  const twice = [...new Set(addedTypes)].filter(t => inc?.covers.includes(t))
  return twice.length ? [`Incoterm ${incoterm} : ${twice.map(costLabel).join(", ").toLowerCase()} est normalement déjà compris dans le prix du fournisseur. Ne l'ajoutez que s'il est réellement facturé en plus ; sinon choisissez « Déjà compris dans le prix ».`] : []
}
