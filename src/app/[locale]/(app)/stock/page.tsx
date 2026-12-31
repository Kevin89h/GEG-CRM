import { requireSchemaPage, hasPermission } from "@/lib/access"
import { createCompanyClient, getCompanyName } from "@/lib/company"
import { createAdminClient } from "@/lib/supabase/admin"
import { fetchAll, joinOne } from "@/lib/fetch-all"
import { depotLabel } from "@/lib/depots"
import { availabilityOf } from "@/lib/stock-availability"
import { isStocked } from "@/lib/product-labels"
import StockDashboard, { type StockRow } from "./StockDashboard"

// Stock of the ACTIVE company (D-C), every sheet followed in stock, read completely. The value is only computed and sent to
// holders of "stock.valeur" (AR-16); a stock without a justified cost is "Non valorisé", never 0 (AR-6).
export default async function StockPage({ params, searchParams }: { params: Promise<{ locale: string }>; searchParams: Promise<{ alertes?: string; depot?: string }> }) {
  const [{ locale }, sp] = await Promise.all([params, searchParams])
  const { db, schema } = await createCompanyClient()
  await requireSchemaPage(schema)
  const seeValue = await hasPermission("stock.valeur")
  type P = { id: string; name: string; product_code: string | null; brand: string | null; packaging: string | null; packaging_other: string | null; is_active: boolean; product_type: string | null; category: unknown; min_stock: number | null; min_stock_alert: boolean | null }
  const [products, view, levels, whs, alerts, values, company, name] = await Promise.all([
    fetchAll<P>(() => db.from("products").select("id, name, product_code, brand, packaging, packaging_other, is_active, product_type, min_stock, min_stock_alert, category:product_categories(name)").not("product_type", "in", "(service,discount)").order("name").order("id")),
    fetchAll<Record<string, unknown>>(() => db.from("stock_disponibilite").select("*").order("product_id")),
    fetchAll<{ product_id: string; warehouse_id: string; quantity: number }>(() => db.from("stock_levels").select("product_id, warehouse_id, quantity").neq("quantity", 0).order("id")),
    fetchAll<{ id: string; name: string; kind: string; is_active: boolean }>(() => db.from("warehouses").select("id, name, kind, is_active").order("name").order("id")),
    fetchAll<{ product_id: string; seuil: number }>(() => db.from("stock_alertes_seuil").select("product_id, seuil").order("product_id")),
    seeValue ? fetchAll<{ product_id: string; quantity: number; quantity_valued: number; unit_cost: number | null }>(() => db.from("stock_valuation").select("product_id, quantity, quantity_valued, unit_cost").order("product_id")) : [],
    createAdminClient().from("companies").select("currency").eq("schema_name", schema).maybeSingle(),
    getCompanyName(schema),
  ])
  const V = new Map(view.map(v => [v.product_id as string, availabilityOf(v)])), A = new Map(alerts.map(a => [a.product_id, Number(a.seuil)])), C = new Map(values.map(v => [v.product_id, v]))
  const L = new Map<string, Record<string, number>>()
  for (const l of levels) L.set(l.product_id, { ...L.get(l.product_id), [l.warehouse_id]: Number(l.quantity) })
  // a consumable is not followed: listed only if a quantity was recorded on it, so that no unit ever disappears from the totals
  const rows: StockRow[] = products.filter(p => isStocked(p.product_type) || L.has(p.id)).map(p => {
    const a = V.get(p.id) ?? availabilityOf(null), c = C.get(p.id)
    return {
      id: p.id, code: p.product_code, name: p.name, brand: p.brand, packaging: (p.packaging === "Autre" ? p.packaging_other : p.packaging) ?? null, category: joinOne(p.category as { name: string } | null)?.name ?? null, active: p.is_active,
      a, depots: L.get(p.id) ?? {}, threshold: A.get(p.id) ?? null,
      // AR-14: reached = physical stock at or under the threshold; a sheet never stocked and without its own threshold is not followed
      thresholdState: A.has(p.id) ? "Seuil atteint" : p.min_stock_alert === false ? "Alerte désactivée" : a.physique > Number(p.min_stock ?? 20) ? "Au-dessus du seuil" : "Non suivi",
      ...(seeValue ? { value: c?.unit_cost == null ? null : Number(c.unit_cost) * Number(c.quantity_valued), unvalued: a.physique + a.isole > 0 ? Math.max(Number(c?.quantity ?? a.physique) - Number(c?.quantity_valued ?? 0), 0) : 0 } : {}),
    }
  }).filter(r => r.active || r.a.physique !== 0 || r.a.isole !== 0 || r.a.reserve !== 0 || r.a.achats !== 0)
  return <StockDashboard locale={locale} company={name} currency={(company.data?.currency as string) ?? "GNF"} seeValue={seeValue} rows={rows} alertsOnly={sp.alertes === "seuil"} initialDepot={sp.depot ?? ""}
    depots={whs.filter(w => w.kind === "physical" && w.is_active).map(w => ({ id: w.id, name: depotLabel(w.name) }))}
    isolated={whs.filter(w => w.kind === "isolated").map(w => ({ id: w.id, name: depotLabel(w.name, w.kind) }))} />
}
