// Server side of the purchase orders: reading of the terms, dependencies that forbid to go back, and trace.
import { NextResponse } from "next/server"
import { currentPerms } from "@/lib/current-perms"
import { allows } from "@/lib/permissions"
import { fetchAll } from "@/lib/fetch-all"
import { INCOTERMS, EMPTY_TERMS, readTerms, type PurchaseTerms, type TaxParam, type TaxRegime } from "@/lib/purchase"

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = { from: (t: string) => any }

/** AR-16: purchase prices, fees and costs are for holders of "produits.prix_achat"; the others work on quantities. */
export async function seesPurchasePrices(): Promise<boolean> {
  return allows(await currentPerms(), "produits.prix_achat")
}
export const refuse = (error: string, status = 409) => NextResponse.json({ error }, { status })

/** Terms in force: the last recorded ones. The older ones stay in the history of the order. */
export async function loadTerms(db: Db, orderId: string): Promise<PurchaseTerms> {
  const [{ data }, { data: o }] = await Promise.all([
    db.from("purchase_order_events").select("payload").eq("order_id", orderId).eq("event_type", "terms").order("created_at", { ascending: false }).limit(1),
    db.from("purchase_orders").select("tax_regime, tax_param_id, tax_rate, tax_in_cost, tax_justification").eq("id", orderId).maybeSingle(),
  ])
  const terms = data?.length ? readTerms(data[0].payload) : EMPTY_TERMS
  // the tax regime lives on the order itself since 29/12/2026; an older order keeps showing what had been noted
  return o?.tax_regime ? { ...terms, tax_regime: o.tax_regime as TaxRegime, tax_param_id: o.tax_param_id, tax_rate: o.tax_rate == null ? null : Number(o.tax_rate), tax_in_cost: o.tax_in_cost === true, tax_justification: o.tax_justification } : terms
}

/** Tax rates confirmed by the accountant and still in force. Empty until they are recorded: no rate is invented. */
export async function loadTaxParams(db: Db): Promise<TaxParam[]> {
  const { data } = await db.from("purchase_tax_params").select("id, label, nature, rate, in_stock_cost").eq("is_active", true).order("label")
  return ((data ?? []) as TaxParam[]).map(p => ({ ...p, rate: Number(p.rate) }))
}
/** Columns of the tax regime for an order. The rate always comes from the confirmed parameter, never from the browser. */
export async function taxColumns(db: Db, terms: PurchaseTerms): Promise<{ error: string } | { columns: Record<string, unknown>; terms: PurchaseTerms }> {
  const regime = terms.tax_regime === "a_preciser" ? null : terms.tax_regime
  let param: TaxParam | undefined
  if (regime && regime !== "sans_taxe" && terms.tax_param_id) {
    param = (await loadTaxParams(db)).find(p => p.id === terms.tax_param_id && p.nature === regime)
    if (!param) return { error: "Ce taux n'est plus en vigueur ou ne correspond pas au régime choisi : choisissez-en un autre." }
  }
  const t = { tax_param_id: param?.id ?? null, tax_rate: regime === "sans_taxe" ? 0 : param?.rate ?? null, tax_in_cost: param?.in_stock_cost ?? false, tax_justification: regime === "sans_taxe" ? terms.tax_justification : null }
  return { columns: { tax_regime: regime, ...t }, terms: { ...terms, ...t } }
}

/** The history table did not exist for Singapore before migration 20261223120000. */
const historyMissing = (message?: string) => !!message && /find the table .*purchase_order_events/.test(message)
/** Reads the history of the orders; empty where that table does not exist yet, any other error is thrown. */
export async function readEvents<T>(build: (q: ReturnType<Db["from"]>) => unknown, db: Db): Promise<T[]> {
  try { return await fetchAll<T>(() => build(db.from("purchase_order_events"))) }
  catch (e) { if (historyMissing((e as Error).message)) return []; throw e }
}
/** An order without its history would lose its terms and notes: refused before anything is written. */
export async function historyRefusal(db: Db): Promise<NextResponse | null> {
  const { error } = await db.from("purchase_order_events").select("id").limit(1)
  return error ? refuse(historyMissing(error.message) ? "Les achats ne sont pas encore ouverts pour cette société : la base doit d'abord être mise à jour. Rien n'a été enregistré." : error.message, 409) : null
}

export async function logEvent(db: Db, orderId: string, type: string, payload: Record<string, unknown>, userId: string): Promise<string | null> {
  const { error } = await db.from("purchase_order_events").insert([{ order_id: orderId, event_type: type, payload, user_id: userId }])
  return error?.message ?? null
}

/** The content of an order is a draft matter only: null when it can be changed, else the refusal. */
export async function draftOnly(db: Db, orderId: string): Promise<NextResponse | null> {
  const { data } = await db.from("purchase_orders").select("status").eq("id", orderId).maybeSingle()
  if (!data) return refuse("Commande introuvable", 404)
  if (data.status === "cancelled") return refuse("Commande annulée : elle ne se modifie plus. Dupliquez-la pour repartir d'un brouillon.")
  if (!["draft", "sent"].includes(data.status)) return refuse("Commande validée : fournisseur, devise, produits, quantités, prix et conditions ne sont plus modifiables. Revenez d'abord au brouillon si rien n'a été reçu ni facturé.")
  return null
}

/** Why an order can neither go back to draft nor be cancelled; null when nothing depends on it. */
export async function dependencyRefusal(db: Db, orderId: string, status: string): Promise<string | null> {
  if (["partial", "received"].includes(status)) return "De la marchandise a déjà été reçue : utilisez un retour fournisseur, la commande ne peut plus être défaite."
  const [{ count: receptions }, { data: invoices }, { data: lines }] = await Promise.all([
    db.from("purchase_receptions").select("id", { count: "exact", head: true }).eq("order_id", orderId),
    db.from("supplier_invoices").select("number").eq("purchase_order_id", orderId).neq("status", "cancelled"),
    db.from("purchase_order_lines").select("product_id, quantity, qty_received").eq("order_id", orderId).not("product_id", "is", null),
  ])
  if (receptions) return "Un bon de réception existe pour cette commande : utilisez un retour fournisseur."
  if (invoices?.length) return `Facture fournisseur ${invoices.map((i: { number: string }) => i.number).join(", ")} rattachée : annulez-la d'abord dans la comptabilité.`
  if (status === "draft" || status === "sent") return null
  // AR-1: a sale may rely on this purchase (commercial availability = physical + to receive − reserved)
  const qty = new Map<string, number>()
  for (const l of (lines ?? []) as { product_id: string; quantity: number; qty_received: number | null }[]) qty.set(l.product_id, (qty.get(l.product_id) ?? 0) + Number(l.quantity) - Number(l.qty_received ?? 0))
  const { data: dispo } = qty.size ? await db.from("stock_disponibilite").select("product_id, reserve, disponibilite_commerciale").in("product_id", [...qty.keys()]) : { data: [] }
  const relied = ((dispo ?? []) as { product_id: string; reserve: number; disponibilite_commerciale: number }[]).filter(d => Number(d.reserve) > 0 && Number(d.disponibilite_commerciale) - (qty.get(d.product_id) ?? 0) < 0)
  if (!relied.length) return null
  const { data: names } = await db.from("products").select("name").in("id", relied.map(d => d.product_id))
  return `Des ventes acceptées comptent sur cet achat (${(names ?? []).map((n: { name: string }) => n.name).join(", ")}) : réglez-les d'abord.`
}

export interface OrderBody {
  order?: Record<string, unknown>
  lines?: { product_id?: string | null; description?: string; quantity?: unknown; fob_unit_price?: unknown }[]
  costs?: { type?: string; label?: string; amount?: unknown; currency?: string; billed_by_supplier?: boolean }[]
  terms?: unknown
}
/** Checks an entry (creation and edition of a draft) and keeps only the known fields. */
export function cleanOrder(body: OrderBody): { error: string } | { header: Record<string, unknown>; lines: Record<string, unknown>[]; costs: { row: Record<string, unknown>; supplier: boolean }[]; terms: PurchaseTerms } {
  const o = body.order ?? {}
  const txt = (v: unknown, max = 4000) => (typeof v === "string" ? v.trim().slice(0, max) || null : null)
  const day = (v: unknown) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) ? v : null)
  if (!txt(o.supplier_name)) return { error: "Choisissez le fournisseur" }
  if (!day(o.order_date)) return { error: "La date de commande est obligatoire" }
  if (o.expected_date && (!day(o.expected_date) || String(o.expected_date) < String(o.order_date))) return { error: "L'arrivée prévue ne peut pas précéder la date de commande" }
  if (!["GNF", "USD", "EUR", "XOF"].includes(String(o.currency))) return { error: "Devise inconnue" }
  if (!INCOTERMS.some(i => i.value === o.incoterm)) return { error: "Choisissez l'incoterm de la commande" }
  const discount = Number(o.global_discount_pct ?? 0)
  if (!(discount >= 0 && discount <= 100)) return { error: "La remise doit être comprise entre 0 et 100 %" }
  const lines = body.lines ?? []
  if (!lines.length) return { error: "Ajoutez au moins un produit" }
  const cleanLines: Record<string, unknown>[] = []
  for (const [i, l] of lines.entries()) {
    const q = Number(l.quantity), p = Number(l.fob_unit_price)
    if (!txt(l.description)) return { error: `Ligne ${i + 1} : choisissez un produit ou saisissez une désignation` }
    if (!(q > 0)) return { error: `Ligne ${i + 1} : la quantité doit être supérieure à zéro` }
    if (l.fob_unit_price === "" || l.fob_unit_price == null || !(p >= 0)) return { error: `Ligne ${i + 1} : saisissez le prix unitaire` }
    cleanLines.push({ product_id: l.product_id || null, description: txt(l.description, 500), quantity: q, fob_unit_price: p, position: i })
  }
  const costs: { row: Record<string, unknown>; supplier: boolean }[] = []
  for (const c of body.costs ?? []) {
    if (!(Number(c.amount) > 0)) return { error: `Frais « ${c.label || c.type} » : saisissez un montant supérieur à zéro` }
    costs.push({ row: { type: c.type, label: txt(c.label, 120) ?? c.type, amount: Number(c.amount), currency: c.currency || o.currency }, supplier: c.billed_by_supplier === true })
  }
  const terms = readTerms(body.terms)
  return {
    header: {
      supplier_id: o.supplier_id || null, supplier_name: txt(o.supplier_name, 200), currency: o.currency, incoterm: o.incoterm,
      order_date: o.order_date, expected_date: day(o.expected_date), notes: txt(o.notes), terms_conditions: txt(o.terms_conditions),
      global_discount_pct: discount, project_code: txt(o.project_code, 60),
    }, lines: cleanLines, costs, terms,
  }
}

/** Writes the fees then the terms that mention them (who invoices what). Returns an error message or null. */
export async function writeCostsAndTerms(db: Db, orderId: string, costs: { row: Record<string, unknown>; supplier: boolean }[], terms: PurchaseTerms, userId: string): Promise<string | null> {
  const ids: string[] = []
  if (costs.length) {
    const { data, error } = await db.from("purchase_costs").insert(costs.map(c => ({ ...c.row, order_id: orderId, created_by: userId }))).select("id, type, label, amount")
    if (error) return error.message
    const left = [...(data as { id: string; type: string; label: string; amount: number }[])]
    for (const c of costs) {
      const i = left.findIndex(x => x.type === c.row.type && x.label === c.row.label && Number(x.amount) === c.row.amount)
      if (i >= 0) { if (c.supplier) ids.push(left[i].id); left.splice(i, 1) }
    }
  }
  return logEvent(db, orderId, "terms", { ...terms, supplier_cost_ids: ids }, userId)
}
