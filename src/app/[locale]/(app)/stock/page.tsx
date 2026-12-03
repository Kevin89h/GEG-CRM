import { createAdminClient } from "@/lib/supabase/admin"
import { requireSchemaPage } from "@/lib/access"
import { getCompanySchema } from "@/lib/company"
import { redirect } from "next/navigation"
import StockDashboard from "./StockDashboard"
import type { Warehouse } from "@/types"

type ProductRow = {
  id: string
  name: string
  reference: string | null
  category: { name: string; color: string } | null
  unit: { name: string } | null
}

type LevelRow = {
  id: string
  quantity: number
  product: { id: string; name: string; reference: string | null; category: { name: string; color: string } | null; unit: { name: string } | null }
  warehouse: { id: string; name: string; city: string | null }
}

function normalizeJoin<T>(val: T | T[] | null | undefined): T | null {
  if (Array.isArray(val)) return val[0] ?? null
  return val ?? null
}

export default async function StockPage({ params, searchParams }: { params: Promise<{ locale: string }>; searchParams: Promise<{ alertes?: string }> }) {
  const { alertes } = await searchParams
  // GEG Singapour has no stock in use: the Stock menu opens its products catalogue directly
  // (the menu entry and the middleware already lead there with the "produits.voir" check, see lib/navigation)
  if ((await getCompanySchema()) === "geg_singapore") {
    const { locale } = await params
    redirect(`/${locale}/stock/produits`)
  }
  await requireSchemaPage("geg_guinee")
  const supabase = createAdminClient().schema("geg_guinee")

  const [{ data: levels }, { data: warehouses }, { data: products }, { data: seuils }] = await Promise.all([
    supabase
      .from("stock_levels")
      .select("*, product:products!inner(id, name, reference, product_type, category:product_categories(name, color), unit:units(name)), warehouse:warehouses(id, name, city)")
      .neq("product.product_type", "service")
      .order("updated_at", { ascending: false }),
    supabase.from("warehouses").select("*").eq("is_active", true).eq("kind", "physical").order("name"),
    supabase.from("products").select("id, name, reference, category:product_categories(name, color), unit:units(name)").eq("is_active", true).neq("product_type", "service").order("name"),
    // AR-14 : références sous le seuil minimum (20 par défaut), négoce pur exclu — liste complète
    supabase.from("stock_alertes_seuil").select("product_id, seuil, physique, reserve, disponible_immediat, en_commande"),
  ])

  const typedLevels: LevelRow[] = (levels ?? []).map((l: Record<string, unknown>) => ({
    id: l.id as string,
    quantity: l.quantity as number,
    product: (() => {
      const p = normalizeJoin(l.product as Record<string, unknown>) as Record<string, unknown> | null
      if (!p) return { id: "", name: "", reference: null, category: null, unit: null }
      return {
        id: p.id as string,
        name: p.name as string,
        reference: (p.reference as string | null) ?? null,
        category: normalizeJoin(p.category as { name: string; color: string } | { name: string; color: string }[] | null),
        unit: normalizeJoin(p.unit as { name: string } | { name: string }[] | null),
      }
    })(),
    warehouse: (() => {
      const w = normalizeJoin(l.warehouse as Record<string, unknown>) as Record<string, unknown> | null
      if (!w) return { id: "", name: "", city: null }
      return { id: w.id as string, name: w.name as string, city: (w.city as string | null) ?? null }
    })(),
  }))

  const typedProducts: ProductRow[] = (products ?? []).map((p: Record<string, unknown>) => ({
    id: p.id as string,
    name: p.name as string,
    reference: (p.reference as string | null) ?? null,
    category: normalizeJoin(p.category as { name: string; color: string } | { name: string; color: string }[] | null),
    unit: normalizeJoin(p.unit as { name: string } | { name: string }[] | null),
  }))

  return (
    <StockDashboard
      levels={typedLevels}
      warehouses={(warehouses ?? []) as Warehouse[]}
      products={typedProducts}
      thresholdAlerts={((seuils ?? []) as Record<string, unknown>[]).map(s => ({
        productId: s.product_id as string, name: typedProducts.find(p => p.id === s.product_id)?.name ?? "—",
        threshold: Number(s.seuil), physical: Number(s.physique), reserved: Number(s.reserve), available: Number(s.disponible_immediat), ordered: Number(s.en_commande),
      })).sort((a, b) => (a.physical - a.threshold) - (b.physical - b.threshold))}
      showAlerts={alertes === "seuil"}
    />
  )
}
