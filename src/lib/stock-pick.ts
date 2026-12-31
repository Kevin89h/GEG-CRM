// Goods that can be moved in stock, for the product search of the operations (server only): active sheets, never a
// service nor a discount, never a sheet whose packaging still waits for a Manager (M5). A consumable is not followed in
// stock: offered only if a quantity was recorded on it, so that it can still be corrected.
import { fetchAll } from "@/lib/fetch-all"
import { isStocked } from "@/lib/product-labels"
import type { PickProduct } from "@/components/purchase/ProductSelect"

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function loadPickProducts(db: any): Promise<PickProduct[]> {
  type P = { id: string; name: string; product_code: string | null; reference: string | null; brand: string | null; packaging: string | null; packaging_other: string | null; packaging_status: string | null; product_type: string | null }
  const [rows, levels] = await Promise.all([
    fetchAll<P>(() => db.from("products").select("id, name, product_code, reference, brand, packaging, packaging_other, packaging_status, product_type").eq("is_active", true).not("product_type", "in", "(service,discount)").order("name").order("id")),
    fetchAll<{ product_id: string }>(() => db.from("stock_levels").select("product_id").neq("quantity", 0).order("id")),
  ])
  const held = new Set(levels.map(l => l.product_id))
  return rows.filter(p => p.packaging_status !== "a_valider" && (isStocked(p.product_type) || held.has(p.id))).map(p => ({ id: p.id, name: p.name, code: p.product_code, reference: p.reference, brand: p.brand, packaging: p.packaging === "Autre" ? p.packaging_other : p.packaging }))
}
