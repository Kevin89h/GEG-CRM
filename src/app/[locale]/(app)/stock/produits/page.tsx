import { createCompanyClient, getCompanyName } from "@/lib/company"
import { createAdminClient } from "@/lib/supabase/admin"
import { hasPermission, requireSchemaPage } from "@/lib/access"
import { fetchAll, joinOne } from "@/lib/fetch-all"
import { lastPurchases } from "@/lib/stock-prices"
import { packagingState } from "@/lib/product-labels"
import ProduitsClient, { type CatalogueRow } from "./ProduitsClient"

// Catalogue of the ACTIVE company (D-C), read completely. Last purchase price: "produits.prix_achat"; average cost
// (CUMP): "stock.valeur". Without the permission the figure is not read at all (AR-16).
export default async function ProduitsPage({ params, searchParams }: { params: Promise<{ locale: string }>; searchParams: Promise<{ nouveau?: string }> }) {
  const [{ locale }, sp] = await Promise.all([params, searchParams])
  const { db, schema } = await createCompanyClient()
  await requireSchemaPage(schema)
  const [seeBuy, seeValue] = await Promise.all([hasPermission("produits.prix_achat"), hasPermission("stock.valeur")])
  type P = { id: string; product_code: string | null; reference: string | null; name: string; brand: string | null; packaging: string | null; packaging_other: string | null; packaging_status: string | null; to_complete: boolean | null; product_type: string | null; sell_price: number | null; currency: string; is_active: boolean; subcategory_id: string | null; grade: string | null; merged_into: string | null; category: unknown; unit: unknown }
  const [products, last, values, company, name, subs, waiting] = await Promise.all([
    fetchAll<P>(() => db.from("products").select("id, product_code, reference, name, brand, packaging, packaging_other, packaging_status, to_complete, product_type, sell_price, currency, is_active, subcategory_id, grade, merged_into, category:product_categories(name), unit:units!products_unit_id_fkey(name, kind)").order("name").order("id")),
    seeBuy ? lastPurchases(db) : null,
    seeValue ? fetchAll<{ product_id: string; unit_cost: number | null }>(() => db.from("stock_valuation").select("product_id, unit_cost").order("product_id")) : [],
    createAdminClient().from("companies").select("currency").eq("schema_name", schema).maybeSingle(), getCompanyName(schema),
    fetchAll<{ id: string; name: string }>(() => db.from("product_categories").select("id, name").not("parent_id", "is", null).order("id")),
    hasPermission("catalogue.fusion").then(async ok => ok ? (await db.from("product_merge_requests").select("id", { count: "exact", head: true }).eq("status", "a_valider")).count ?? 0 : 0),
  ])
  const sub = new Map(subs.map(s => [s.id, s.name])), label = new Map(products.map(p => [p.id, p.product_code ?? p.name]))
  // codes of the sheets merged into a kept one: they stay searchable on it
  const former = new Map<string, string[]>()
  for (const p of products) if (p.merged_into) former.set(p.merged_into, [...(former.get(p.merged_into) ?? []), p.product_code ?? p.name])
  const cump = new Map(values.map(v => [v.product_id, v.unit_cost]))
  const rows: CatalogueRow[] = products.map(p => {
    const l = last?.get(p.id), c = cump.get(p.id), unit = joinOne(p.unit as { name: string; kind: string | null } | null)
    return {
      id: p.id, code: p.product_code, reference: p.reference, name: p.name, brand: p.brand, packaging: (p.packaging === "Autre" ? p.packaging_other : p.packaging) ?? null, toValidate: p.packaging_status === "a_valider", toComplete: !!p.to_complete,
      type: p.product_type ?? "storable", category: joinOne(p.category as { name: string } | null)?.name ?? null, subcategory: sub.get(p.subcategory_id ?? "") ?? null, grade: p.grade, merged: p.merged_into ? label.get(p.merged_into) ?? null : null, former: (former.get(p.id) ?? []).join(", ") || null, unit: unit?.name ?? null, state: p.merged_into ? "sans" : packagingState(p.product_type, unit?.kind, p.packaging, unit?.name), active: p.is_active,
      sell: p.sell_price == null ? null : Number(p.sell_price), sellCurrency: p.currency,
      ...(seeBuy ? { last: l?.price ?? null, lastCurrency: l?.currency ?? null, lastOrder: l?.order ?? null } : {}), ...(seeValue ? { cump: c == null || p.merged_into ? null : Number(c) } : {}),
    }
  })
  return <ProduitsClient locale={locale} company={name} currency={(company.data?.currency as string) ?? "GNF"} rows={rows} seeBuy={seeBuy} seeValue={seeValue} merges={waiting} openNew={sp.nouveau === "1"} />
}
