// Purchase prices and costs shown on the catalogue and on a product sheet (server only). Four different figures that
// must never be confused (REC-070, REC-084): last contractual purchase price, last landed cost of a reception, average
// cost of the company (CUMP, AR-6) and indicative selling price. The caller checks the permissions BEFORE reading.
import { fetchAll, joinOne } from "@/lib/fetch-all"

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any
export interface LastPurchase { price: number; currency: string; orderId: string; order: string; date: string | null; supplier: string | null }

/** Last price of a VALIDATED supplier order (drafts and cancelled orders are not prices), per product. */
export async function lastPurchases(db: Db, productId?: string): Promise<Map<string, LastPurchase>> {
  type L = { product_id: string; fob_unit_price: number; o: unknown }
  type O = { id: string; number: string; currency: string; order_date: string | null; created_at: string; supplier_name: string | null }
  const lines = await fetchAll<L>(() => {
    const q = db.from("purchase_order_lines").select("id, product_id, fob_unit_price, o:purchase_orders!inner(id, number, currency, order_date, created_at, supplier_name, status)")
      .not("o.status", "in", "(draft,sent,cancelled)")
    return (productId ? q.eq("product_id", productId) : q.not("product_id", "is", null)).order("id")
  })
  const best = new Map<string, { at: string; v: LastPurchase }>()
  for (const l of lines) {
    const o = joinOne(l.o as O)
    if (!o || !(Number(l.fob_unit_price) > 0)) continue
    const at = `${o.order_date ?? o.created_at.slice(0, 10)}|${o.created_at}`
    if (at > (best.get(l.product_id)?.at ?? "")) best.set(l.product_id, { at, v: { price: Number(l.fob_unit_price), currency: o.currency, orderId: o.id, order: o.number, date: o.order_date, supplier: o.supplier_name } })
  }
  return new Map([...best].map(([k, x]) => [k, x.v]))
}
