import { createCompanyClient, getCompanyName } from "@/lib/company"
import { createAdminClient } from "@/lib/supabase/admin"
import { hasPermission, requireSchemaPage } from "@/lib/access"
import { fetchAll, joinOne } from "@/lib/fetch-all"
import { lastPurchases } from "@/lib/stock-prices"
import ProduitsClient, { type CatalogueRow } from "./ProduitsClient"

// Catalogue of the ACTIVE company (D-C), read completely. Last purchase price: "produits.prix_achat"; average cost
// (CUMP): "stock.valeur". Without the permission the figure is not read at all (AR-16).
export default async function ProduitsPage({ params, searchParams }: { params: Promise<{ locale: string }>; searchParams: Promise<{ nouveau?: string }> }) {
  const [{ locale }, sp] = await Promise.all([params, searchParams])
  const { db, schema } = await createCompanyClient()
  await requireSchemaPage(schema)
  const [seeBuy, seeValue] = await Promise.all([hasPermission("produits.prix_achat"), hasPermission("stock.valeur")])
  type P = { id: string; product_code: string | null; reference: string | null; name: string; brand: string | null; packaging: string | null; packaging_other: string | null; packaging_status: string | null; product_type: string | null; sell_price: number | null; currency: string; is_active: boolean; category: unknown; unit: unknown }
  const [products, categories, units, last, values, company, name] = await Promise.all([
    fetchAll<P>(() => db.from("products").select("id, product_code, reference, name, brand, packaging, packaging_other, packaging_status, product_type, sell_price, currency, is_active, category:product_categories(name), unit:units(name)").order("name").order("id")),
    fetchAll<{ id: string; name: string }>(() => db.from("product_categories").select("id, name").is("merged_into", null).order("name").order("id")),
    fetchAll<{ id: string; name: string }>(() => db.from("units").select("id, name").order("name").order("id")),
    seeBuy ? lastPurchases(db) : null,
    seeValue ? fetchAll<{ product_id: string; unit_cost: number | null }>(() => db.from("stock_valuation").select("product_id, unit_cost").order("product_id")) : [],
    createAdminClient().from("companies").select("currency").eq("schema_name", schema).maybeSingle(), getCompanyName(schema),
  ])
  const cump = new Map(values.map(v => [v.product_id, v.unit_cost]))
  const rows: CatalogueRow[] = products.map(p => {
    const l = last?.get(p.id), c = cump.get(p.id)
    return {
      id: p.id, code: p.product_code, reference: p.reference, name: p.name, brand: p.brand, packaging: (p.packaging === "Autre" ? p.packaging_other : p.packaging) ?? null, toValidate: p.packaging_status === "a_valider",
      type: p.product_type ?? "storable", category: joinOne(p.category as { name: string } | null)?.name ?? null, unit: joinOne(p.unit as { name: string } | null)?.name ?? null, active: p.is_active,
      sell: p.sell_price == null ? null : Number(p.sell_price), sellCurrency: p.currency,
      ...(seeBuy ? { last: l?.price ?? null, lastCurrency: l?.currency ?? null, lastOrder: l?.order ?? null } : {}), ...(seeValue ? { cump: c == null ? null : Number(c) } : {}),
    }
  })
  return <ProduitsClient locale={locale} company={name} currency={(company.data?.currency as string) ?? "GNF"} rows={rows} categories={categories} units={units} seeBuy={seeBuy} seeValue={seeValue} openNew={sp.nouveau === "1"} />
}
