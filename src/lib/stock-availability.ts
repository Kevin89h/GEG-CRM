// Availability of a product (AR-1 / M4), explained unit by unit (server only). Figures come from the database view
// "stock_disponibilite", the only calculation of the CRM; the lists below are what the view adds up. No value.
import { fetchAll, fetchByIds, joinOne } from "@/lib/fetch-all"
import { depotLabel } from "@/lib/depots"
import { OPEN_STATUSES, STAGE_LABEL, purchaseStage } from "@/lib/purchase"

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any
export interface Availability { physique: number; isole: number; transit: number; achats: number; reserve: number; immediat: number; commerciale: number }
export interface AvailabilityDetail {
  totals: Availability
  depots: { id: string; name: string; kind: string; active: boolean; quantity: number }[]
  transit: { id: string; number: string | null; from: string; to: string; quantity: number }[]
  purchases: { id: string; number: string; supplier: string; ordered: number; received: number; remaining: number; expected: string | null; stage: string; counted: boolean }[]
  commitments: { id: string; kind: "devis" | "facture"; number: string; client: string; quantity: number }[]
}
export const availabilityOf = (r: Record<string, unknown> | null | undefined): Availability => {
  const n = (k: string) => Number(r?.[k] ?? 0)
  return { physique: n("physique"), isole: n("isole"), transit: n("en_transit"), achats: n("achats_a_recevoir"), reserve: n("reserve"), immediat: n("disponible_immediat"), commerciale: n("disponibilite_commerciale") }
}

export async function loadAvailability(db: Db, productId: string): Promise<AvailabilityDetail> {
  const [view, whs, levels, transit, lines, commitments] = await Promise.all([
    db.from("stock_disponibilite").select("*").eq("product_id", productId).maybeSingle(),
    fetchAll<{ id: string; name: string; kind: string; is_active: boolean }>(() => db.from("warehouses").select("id, name, kind, is_active").order("name").order("id")),
    fetchAll<{ warehouse_id: string; quantity: number }>(() => db.from("stock_levels").select("warehouse_id, quantity").eq("product_id", productId).order("warehouse_id")),
    fetchAll<{ qty_sent: number; qty_received: number; t: unknown }>(() => db.from("stock_transfer_lines").select("id, qty_sent, qty_received, t:stock_transfers!inner(id, number, status, from_warehouse_id, to_warehouse_id)").eq("product_id", productId).in("t.status", ["in_transit", "partially_received", "gap_pending"]).order("id")),
    fetchAll<{ id: string; quantity: number; qty_received: number | null; o: unknown }>(() => db.from("purchase_order_lines").select("id, quantity, qty_received, o:purchase_orders!inner(id, number, supplier_name, status, expected_date, order_date)").eq("product_id", productId).order("id")),
    fetchAll<{ source: string; document_id: string; document: string; line_id: string; quantite: number; account_id: string | null }>(() => db.from("stock_engagements").select("source, document_id, document, line_id, quantite, account_id").eq("product_id", productId).order("line_id")),
  ])
  if (view.error) throw new Error(view.error.message)
  const [received, accounts] = await Promise.all([
    fetchByIds<{ order_line_id: string; quantity: number }>(lines.map(l => l.id), p => db.from("purchase_reception_lines").select("id, order_line_id, quantity").in("order_line_id", p).order("id")),
    fetchByIds<{ id: string; name: string }>(commitments.map(c => c.account_id), p => db.from("accounts").select("id, name").in("id", p).order("id")),
  ])
  const wh = new Map(whs.map(w => [w.id, depotLabel(w.name, w.kind)]))
  const client = new Map(accounts.map(a => [a.id, a.name]))
  type T = { id: string; number: string | null; from_warehouse_id: string; to_warehouse_id: string }
  type O = { id: string; number: string; supplier_name: string | null; status: string; expected_date: string | null; order_date: string | null }
  return {
    totals: availabilityOf(view.data),
    depots: whs.map(w => ({ id: w.id, name: wh.get(w.id)!, kind: w.kind, active: w.is_active, quantity: levels.filter(l => l.warehouse_id === w.id).reduce((s, l) => s + Number(l.quantity), 0) }))
      .filter(w => w.quantity !== 0 || (w.kind === "physical" && w.active)),
    transit: transit.map(l => { const t = joinOne(l.t as T)!; return { id: t.id, number: t.number, from: wh.get(t.from_warehouse_id) ?? "—", to: wh.get(t.to_warehouse_id) ?? "—", quantity: Number(l.qty_sent) - Number(l.qty_received) } }).filter(t => t.quantity > 0),
    purchases: lines.map(l => {
      const o = joinOne(l.o as O)!
      const got = Math.max(Number(l.qty_received ?? 0), received.filter(r => r.order_line_id === l.id).reduce((s, r) => s + Number(r.quantity), 0))
      const counted = OPEN_STATUSES.includes(o.status)
      return { id: o.id, number: o.number, supplier: o.supplier_name ?? "—", ordered: Number(l.quantity), received: got, remaining: counted ? Math.max(Number(l.quantity) - got, 0) : 0, expected: o.expected_date, stage: STAGE_LABEL[purchaseStage(o.status)], counted, date: o.order_date ?? "" }
    }).sort((a, b) => Number(b.remaining > 0) - Number(a.remaining > 0) || b.date.localeCompare(a.date)),
    commitments: commitments.filter(c => Number(c.quantite) > 0).map(c => ({ id: c.document_id, kind: c.source === "devis" ? "devis" as const : "facture" as const, number: c.document, client: client.get(c.account_id ?? "") ?? "—", quantity: Number(c.quantite) })),
  }
}
