import { createCompanyClient } from "@/lib/company"
import { fetchAll } from "@/lib/fetch-all"
import { labelDepots } from "@/lib/depots"
import { loadPickProducts } from "@/lib/stock-pick"
import NouveauMouvementClient from "./NouveauMouvementClient"

// Exceptional entry or exit ("stock.mouvement_manuel"), with a compulsory reason. Every other flow has its own document.
export default async function NouveauMouvementPage({ params, searchParams }: { params: Promise<{ locale: string }>; searchParams: Promise<{ product?: string }> }) {
  const [{ locale }, { product }] = await Promise.all([params, searchParams])
  const { db } = await createCompanyClient()
  const [depots, products, levels] = await Promise.all([
    fetchAll<{ id: string; name: string; kind: string }>(() => db.from("warehouses").select("id, name, kind").eq("is_active", true).eq("kind", "physical").order("name").order("id")),
    loadPickProducts(db),
    fetchAll<{ product_id: string; warehouse_id: string; quantity: number }>(() => db.from("stock_levels").select("product_id, warehouse_id, quantity").neq("quantity", 0).order("id")),
  ])
  const stock: Record<string, Record<string, number>> = {}
  for (const l of levels) (stock[l.product_id] ??= {})[l.warehouse_id] = Number(l.quantity)
  return <NouveauMouvementClient locale={locale} depots={labelDepots(depots)} products={products} stock={stock} initialProduct={products.some(p => p.id === product) ? product! : ""} />
}
