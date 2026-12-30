import { createCompanyClient } from "@/lib/company"
import { getMarketRates } from "@/lib/fx"
import { fetchAll, joinOne } from "@/lib/fetch-all"
import { hasPermission } from "@/lib/access"
import { readEvents, seesPurchasePrices } from "@/lib/purchase-server"
import { entersStock, purchaseAmounts, purchaseStage, readTerms, STAGE_LABEL } from "@/lib/purchase"
import AchatsClient, { type PurchaseRow } from "./AchatsClient"

type Raw = {
  id: string; number: string; supplier_name: string | null; status: string; currency: string; order_date: string | null; expected_date: string | null; global_discount_pct: number | null
  lines: { product_id: string | null; product: { product_type: string | null } | { product_type: string | null }[] | null; quantity: number; fob_unit_price: number; qty_received: number | null }[]; costs: { id: string; type: string; amount: number; currency: string | null }[]
}
type Inv = { id: string; number: string; purchase_order_id: string; status: string; total_ttc: number; currency: string; payments: { amount: number }[] }

export default async function AchatsPage({ searchParams }: { searchParams: Promise<{ reste?: string }> }) {
  const toReceive = (await searchParams).reste === "1"
  const { db } = await createCompanyClient()
  const [prices, seeInvoices] = await Promise.all([seesPurchasePrices(), hasPermission("factures_fournisseurs.voir")])
  const [orders, invoices, termEvents] = await Promise.all([
    fetchAll<Raw>(() => db.from("purchase_orders")
      .select("id, number, supplier_name, status, currency, order_date, expected_date, global_discount_pct, lines:purchase_order_lines(product_id, quantity, fob_unit_price, qty_received, product:products(product_type)), costs:purchase_costs(id, type, amount, currency)")
      .order("created_at", { ascending: false }).order("id")),
    prices && seeInvoices ? fetchAll<Inv>(() => db.from("supplier_invoices").select("id, number, purchase_order_id, status, total_ttc, currency, payments:supplier_payments(amount)").not("purchase_order_id", "is", null).neq("status", "cancelled").order("id")) : [],
    prices ? readEvents<{ order_id: string; payload: unknown }>(q => q.select("order_id, payload").eq("event_type", "terms").order("created_at").order("id"), db) : [],
  ])
  const terms = new Map(termEvents.map(e => [e.order_id, readTerms(e.payload)]))
  const byOrder = new Map<string, Inv[]>()
  for (const i of invoices) byOrder.set(i.purchase_order_id, [...(byOrder.get(i.purchase_order_id) ?? []), i])
  const today = new Date().toISOString().slice(0, 10)

  const rows: PurchaseRow[] = orders.map(o => {
    const stage = purchaseStage(o.status)
    const a = purchaseAmounts({ discountPct: Number(o.global_discount_pct ?? 0), currency: o.currency }, o.lines.map(l => ({ quantity: Number(l.quantity), price: Number(l.fob_unit_price), stock: entersStock(l.product_id, joinOne<{ product_type: string | null }>(l.product)?.product_type) })),
      o.costs.map(c => ({ ...c, amount: Number(c.amount) })), terms.get(o.id) ?? readTerms(null))
    const inv = byOrder.get(o.id) ?? []
    const paidOf = (i: Inv) => (i.status === "paid" ? Number(i.total_ttc) : i.payments.reduce((s, p) => s + Number(p.amount), 0))
    const same = inv.filter(i => i.currency === o.currency)
    const ordered = o.lines.reduce((s, l) => s + Number(l.quantity), 0), received = o.lines.reduce((s, l) => s + Number(l.qty_received ?? 0), 0)
    return {
      id: o.id, number: o.number, supplier: o.supplier_name ?? "-", stage: STAGE_LABEL[stage], currency: o.currency, orderDate: o.order_date, expectedDate: o.expected_date,
      late: ["ordered", "partial"].includes(stage) && !!o.expected_date && o.expected_date < today,
      ordered, received, remaining: ["ordered", "partial"].includes(stage) ? Math.max(0, ordered - received) : 0,
      // supplier amounts: never sent to a browser without the purchase price permission (AR-16)
      total: prices ? a.ttc ?? a.ht : null, totalIsHt: a.ttc == null,
      invoiced: prices && seeInvoices ? same.reduce((s, i) => s + Number(i.total_ttc), 0) : null,
      paid: prices && seeInvoices ? same.reduce((s, i) => s + paidOf(i), 0) : null,
      due: prices && seeInvoices ? same.reduce((s, i) => s + Math.max(0, Number(i.total_ttc) - paidOf(i)), 0) : null,
      invoices: inv.map(i => ({ id: i.id, number: i.number, otherCurrency: i.currency !== o.currency })),
    }
  })
  // D-01: market rates for the indicative EUR total of the multi-currency summaries
  const fx = await getMarketRates()
  return <AchatsClient key={String(toReceive)} toReceive={toReceive} rows={rows} prices={prices} seeInvoices={prices && seeInvoices} fx={fx} />
}
