import { createAdminClient } from "@/lib/supabase/admin"
import { createClient } from "@/lib/supabase/server"
import { getAccess, requireSchemaPage } from "@/lib/access"
import { MANAGER_ROLES } from "@/lib/catalog-identity"
import { notFound } from "next/navigation"
import ProductDetailClient from "./ProductDetailClient"
import { hasPermission } from "@/lib/access"

export default async function ProductDetailPage({ params }: { params: Promise<{ locale: string; id: string }> }) {
  const { locale, id } = await params
  await requireSchemaPage("geg_guinee")
  const db = createAdminClient().schema("geg_guinee")
  const supabase = await createClient()

  const { data: { user } } = await supabase.auth.getUser()
  const { data: profile } = user
    ? await supabase.from("profiles").select("role").eq("id", user.id).single()
    : { data: null }
  void profile
  // Edit, delete and internal references: "produits.gerer" / "produits.prix_achat" (D4)
  const [isAdmin, seeBuyPrice] = await Promise.all([hasPermission("produits.gerer"), hasPermission("produits.prix_achat")])

  const [
    { data: product },
    { data: stockLevels },
    { data: moves },
    { data: categories },
    { data: units },
    { data: warehouses },
    { data: documents },
  ] = await Promise.all([
    db.from("products")
      .select("*, category:product_categories(id, name, color), unit:units(id, name, type)")
      .eq("id", id)
      .single(),
    db.from("stock_levels")
      .select("quantity, warehouse:warehouses(id, name)")
      .eq("product_id", id),
    db.from("stock_moves")
      .select("id, type, quantity, date, reference, from_warehouse_id, to_warehouse_id")
      .eq("product_id", id)
      .order("date", { ascending: false })
      .limit(50),
    db.from("product_categories").select("id, name, color").order("name"),
    db.from("units").select("id, name, type").order("name"),
    db.from("warehouses").select("id, name").eq("is_active", true).eq("kind", "physical"),
    db.from("product_documents")
      .select("id, type, name, url, file_size, created_at")
      .eq("product_id", id)
      .order("created_at", { ascending: false }),
  ])

  if (!product) notFound()

  const totalStock = (stockLevels ?? []).reduce((s, l) => s + Number(l.quantity), 0)
  const incoming = (moves ?? []).filter(m => m.type === "in").reduce((s, m) => s + Number(m.quantity), 0)
  const outgoing = (moves ?? []).filter(m => m.type === "out").reduce((s, m) => s + Number(m.quantity), 0)

  return (
    <ProductDetailClient
      product={(seeBuyPrice ? product : { ...product, buy_price: null, buy_price_currency: null, sku: null, internal_notes: null }) as Parameters<typeof ProductDetailClient>[0]["product"]}
      stockLevels={(stockLevels ?? []) as unknown as Parameters<typeof ProductDetailClient>[0]["stockLevels"]}
      moves={(moves ?? []) as unknown as Parameters<typeof ProductDetailClient>[0]["moves"]}
      documents={documents ?? []}
      totalStock={totalStock}
      incoming={incoming}
      outgoing={outgoing}
      categories={categories ?? []}
      units={units ?? []}
      warehouses={warehouses ?? []}
      locale={locale}
      isAdmin={isAdmin}
      canValidatePackaging={MANAGER_ROLES.includes((await getAccess())?.role ?? "")}
    />
  )
}
