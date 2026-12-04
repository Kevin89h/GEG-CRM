import { createSchemaClient } from "@/lib/supabase/admin"
import { notFound } from "next/navigation"
import ProductDetailClient from "./ProductDetailClient"
import StockChantierPanel from "./StockChantierPanel"
import { createAdminClient } from "@/lib/supabase/admin"
import { getAccess, hasPermission } from "@/lib/access"
import { MANAGER_ROLES } from "@/lib/catalog-identity"
import { getCompanyName, getCompanySchema } from "@/lib/company"

type Props = Parameters<typeof ProductDetailClient>[0]

// Product fiche of the ACTIVE company: an id from the other company is "not found".
// D-C (03/12/2026): stock (levels, moves, warehouses) is read for the active company, GEG Singapour included.
export default async function ProductDetailPage({ params }: { params: Promise<{ locale: string; id: string }> }) {
  const { locale, id } = await params
  const schema = await getCompanySchema()
  const stockEnabled = true
  const db = createSchemaClient(schema)

  // Edit, delete and internal references: "produits.gerer" / "produits.prix_achat" (D4)
  const [isAdmin, seeBuyPrice, seeValue] = await Promise.all([hasPermission("produits.gerer"), hasPermission("produits.prix_achat"), hasPermission("stock.valeur")])
  // AR-16 : la valorisation n'est lue (et envoyée au navigateur) que pour les détenteurs de « stock.valeur »
  const [{ data: valuation }, { data: company }] = await Promise.all([
    seeValue ? db.from("stock_valuation").select("quantity, quantity_valued, unit_cost").eq("product_id", id).maybeSingle() : Promise.resolve({ data: null }),
    createAdminClient().from("companies").select("currency").eq("schema_name", schema).maybeSingle(),
  ])

  const none = Promise.resolve({ data: [] as unknown[] })
  const [
    { data: product },
    { data: stockLevels },
    { data: moves },
    { data: categories },
    { data: units },
    { data: warehouses },
    { data: documents },
    companyName,
  ] = await Promise.all([
    db.from("products")
      .select("*, category:product_categories(id, name, color), unit:units(id, name, type)")
      .eq("id", id)
      .maybeSingle(),
    stockEnabled
      ? db.from("stock_levels")
        .select("quantity, warehouse:warehouses(id, name)")
        .eq("product_id", id)
      : none,
    stockEnabled
      ? db.from("stock_moves")
        .select("id, type, quantity, date, reference, from_warehouse_id, to_warehouse_id")
        .eq("product_id", id)
        .order("date", { ascending: false })
        .limit(50)
      : none,
    db.from("product_categories").select("id, name, color").order("name"),
    db.from("units").select("id, name, type").order("name"),
    stockEnabled ? db.from("warehouses").select("id, name").eq("is_active", true).eq("kind", "physical") : none,
    db.from("product_documents")
      .select("id, type, name, url, file_size, created_at")
      .eq("product_id", id)
      .order("created_at", { ascending: false }),
    getCompanyName(schema),
  ])

  if (!product) notFound()

  const levels = (stockLevels ?? []) as unknown as Props["stockLevels"]
  const moveRows = (moves ?? []) as unknown as Props["moves"]
  const totalStock = levels.reduce((s, l) => s + Number(l.quantity), 0)
  const incoming = moveRows.filter(m => m.type === "in").reduce((s, m) => s + Number(m.quantity), 0)
  const outgoing = moveRows.filter(m => m.type === "out").reduce((s, m) => s + Number(m.quantity), 0)
  // GEG Singapour has no product code: always provide the field
  const row = { ...product, product_code: product.product_code ?? null }

  const v = valuation as { quantity: number; quantity_valued: number; unit_cost: number | null } | null
  return (
    <>
    <ProductDetailClient
      product={(seeBuyPrice ? row : { ...row, buy_price: null, buy_price_currency: null, sku: null, internal_notes: null }) as Props["product"]}
      stockLevels={levels}
      moves={moveRows}
      documents={(documents ?? []) as Props["documents"]}
      totalStock={totalStock}
      incoming={incoming}
      outgoing={outgoing}
      categories={categories ?? []}
      units={units ?? []}
      warehouses={(warehouses ?? []) as Props["warehouses"]}
      locale={locale}
      isAdmin={isAdmin}
      companyName={companyName}
      stockEnabled={stockEnabled}
      canValidatePackaging={MANAGER_ROLES.includes((await getAccess())?.role ?? "")}
      valuation={seeValue ? {
        quantity: Number(v?.quantity ?? totalStock), quantityValued: Number(v?.quantity_valued ?? 0),
        unitCost: v?.unit_cost == null ? null : Number(v.unit_cost), currency: (company as { currency: string | null } | null)?.currency ?? "",
      } : null}
    />
    {stockEnabled && (
      <StockChantierPanel
        productId={id}
        warehouses={(warehouses ?? []) as { id: string; name: string }[]}
        minStock={product.min_stock == null ? null : Number(product.min_stock)}
        minStockAlert={product.min_stock_alert !== false}
        valuation={seeValue ? {
          quantity: Number(v?.quantity ?? totalStock), quantityValued: Number(v?.quantity_valued ?? 0),
          unitCost: v?.unit_cost == null ? null : Number(v.unit_cost), currency: (company as { currency: string | null } | null)?.currency ?? "",
        } : null}
      />
    )}
    </>
  )
}
