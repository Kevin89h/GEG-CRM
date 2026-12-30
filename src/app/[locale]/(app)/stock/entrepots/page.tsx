import { createCompanyClient } from "@/lib/company"
import { createAdminClient } from "@/lib/supabase/admin"
import { fetchAll } from "@/lib/fetch-all"
import { depotLabel } from "@/lib/depots"
import { isGoods } from "@/lib/product-labels"
import EntrepotsClient, { type DepotRow } from "./EntrepotsClient"

// Depots of the active company, active or not. An address counts as confirmed only when somebody confirmed that very
// text on this screen (journal event "adresse_confirmee"): the recorded text is kept, never guessed nor erased.
export default async function EntrepotsPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params
  const { db, schema } = await createCompanyClient()
  const [whs, levels, transfers, sessions, { data: confirmed }] = await Promise.all([
    fetchAll<{ id: string; name: string; city: string | null; address: string | null; kind: string; is_active: boolean }>(() => db.from("warehouses").select("id, name, city, address, kind, is_active").order("name").order("id")),
    fetchAll<{ warehouse_id: string; quantity: number; product: { product_type: string } | null }>(() => db.from("stock_levels").select("warehouse_id, quantity, product:products(product_type)").neq("quantity", 0).order("id")),
    fetchAll<{ from_warehouse_id: string; to_warehouse_id: string }>(() => db.from("stock_transfers").select("id, from_warehouse_id, to_warehouse_id").in("status", ["draft", "in_transit", "partially_received", "gap_pending"]).order("id")),
    fetchAll<{ warehouse_id: string }>(() => db.from("inventory_sessions").select("id, warehouse_id").in("status", ["comptage", "a_valider"]).order("id")),
    createAdminClient().from("audit_events").select("entity_id, new_values").eq("entity_type", "warehouse_address").eq("company", schema).order("id", { ascending: false }).limit(500),
  ])
  const last = new Map<string, string>()
  for (const e of (confirmed ?? []) as { entity_id: string; new_values: { address?: string } | null }[]) if (!last.has(e.entity_id)) last.set(e.entity_id, e.new_values?.address ?? "")
  // same rule as the stock screen: an old quantity left on a service sheet is not a physical unit
  const services = levels.filter(l => !isGoods(l.product?.product_type ?? "storable"))
  const goods = levels.filter(l => !services.includes(l))
  const rows: DepotRow[] = whs.map(w => {
    const mine = goods.filter(l => l.warehouse_id === w.id)
    return {
      id: w.id, name: w.name, label: depotLabel(w.name, w.kind), city: w.city, address: w.address, kind: w.kind, active: w.is_active,
      addressConfirmed: !!w.address && last.get(w.id) === w.address, units: mine.reduce((s, l) => s + Number(l.quantity), 0), products: mine.length,
      open: transfers.filter(t => t.from_warehouse_id === w.id || t.to_warehouse_id === w.id).length + sessions.filter(s => s.warehouse_id === w.id).length,
    }
  })
  return <EntrepotsClient locale={locale} rows={rows} serviceUnits={services.reduce((s, l) => s + Number(l.quantity), 0)} />
}
