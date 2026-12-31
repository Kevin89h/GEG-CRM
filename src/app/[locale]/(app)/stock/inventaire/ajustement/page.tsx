import { createCompanyClient } from "@/lib/company"
import { fetchAll, joinOne } from "@/lib/fetch-all"
import { depotLabel } from "@/lib/depots"
import { isStocked } from "@/lib/product-labels"
import AjustementClient, { type AdjustProduct } from "./AjustementClient"

// Adjustment of the stock of one depot (GEG 30/12/2026): Admin and Super admin only (rule of the page in permissions.ts,
// then the API, then the database). The quantity entered is what is really there; the stock changes only when another
// Admin validates. A depot being counted, or a product already waiting, cannot be adjusted.
export default async function AjustementPage({ searchParams }: { searchParams: Promise<{ depot?: string; produit?: string }> }) {
  const { depot, produit } = await searchParams
  const { db } = await createCompanyClient()
  type P = { id: string; name: string; product_code: string | null; brand: string | null; packaging: string | null; packaging_other: string | null; is_active: boolean; product_type: string | null; category: unknown }
  const [whs, products, levels, open] = await Promise.all([
    fetchAll<{ id: string; name: string }>(() => db.from("warehouses").select("id, name").eq("is_active", true).eq("kind", "physical").order("name").order("id")),
    fetchAll<P>(() => db.from("products").select("id, name, product_code, brand, packaging, packaging_other, is_active, product_type, category:product_categories(name)").not("product_type", "in", "(service,discount)").order("name").order("id")),
    fetchAll<{ product_id: string; warehouse_id: string; quantity: number }>(() => db.from("stock_levels").select("product_id, warehouse_id, quantity").neq("quantity", 0).order("id")),
    fetchAll<{ id: string; warehouse_id: string; kind: string; inventory_counts: { product_id: string }[] }>(() => db.from("inventory_sessions").select("id, warehouse_id, kind, inventory_counts(product_id)").in("status", ["comptage", "a_valider"]).order("id")),
  ])
  const stock = new Map<string, Record<string, number>>()
  for (const l of levels) stock.set(l.product_id, { ...stock.get(l.product_id), [l.warehouse_id]: Number(l.quantity) })
  const rows: AdjustProduct[] = products.filter(p => (p.is_active && isStocked(p.product_type)) || stock.has(p.id)).map(p => ({
    productId: p.id, code: p.product_code, name: p.name, brand: p.brand, packaging: (p.packaging === "Autre" ? p.packaging_other : p.packaging) ?? null,
    category: joinOne(p.category as { name: string } | null)?.name ?? null, stock: stock.get(p.id) ?? {},
  }))
  const counting: Record<string, string> = {}, waiting: Record<string, Record<string, string>> = {}
  for (const s of open) {
    if (s.kind !== "ajustement") counting[s.warehouse_id] = s.id
    else for (const c of s.inventory_counts) (waiting[s.warehouse_id] ??= {})[c.product_id] = s.id
  }
  return <AjustementClient depots={whs.map(w => ({ id: w.id, name: depotLabel(w.name) }))} products={rows} counting={counting} waiting={waiting}
    initialDepot={whs.some(w => w.id === depot) ? depot! : ""} initialProduct={rows.find(r => r.productId === produit)?.code ?? ""} />
}
