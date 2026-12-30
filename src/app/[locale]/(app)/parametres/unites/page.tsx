import { createCompanyClient, getCompanyName } from "@/lib/company"
import { requireSchemaPage } from "@/lib/access"
import { fetchAll, joinOne } from "@/lib/fetch-all"
import { loadPackagings } from "@/lib/catalog-identity"
import { packagingState } from "@/lib/product-labels"
import UnitesClient, { type CategoryRow } from "./UnitesClient"

// Categories and packagings of the ACTIVE company, Admin and Super admin only (GEG 30/12/2026, page rule "catalogue.referentiels")
export default async function ReferentielsPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params
  const { db, schema } = await createCompanyClient()
  await requireSchemaPage(schema)
  type C = { id: string; name: string; is_active: boolean; merged_into: string | null }
  type P = { id: string; category_id: string | null; unit_id: string | null; product_type: string | null; packaging: string | null; is_active: boolean; unit: unknown }
  const [categories, packagings, products, company] = await Promise.all([
    fetchAll<C>(() => db.from("product_categories").select("id, name, is_active, merged_into").order("name").order("id")), loadPackagings(db, true),
    fetchAll<P>(() => db.from("products").select("id, category_id, unit_id, product_type, packaging, is_active, unit:units!products_unit_id_fkey(name, kind)").order("id")), getCompanyName(schema),
  ])
  const count = (k: "category_id" | "unit_id", id: string) => products.filter(p => p[k] === id).length
  const states = products.map(p => { const u = joinOne(p.unit as { name: string; kind: string | null } | null); return packagingState(p.product_type, u?.kind, p.packaging, u?.name) })
  const rows: CategoryRow[] = categories.filter(c => !c.merged_into).map(c => ({ id: c.id, name: c.name, is_active: c.is_active, products: count("category_id", c.id), merged: categories.filter(m => m.merged_into === c.id).map(m => m.name) }))
  return <UnitesClient locale={locale} company={company} categories={rows} packagings={packagings.map(p => ({ ...p, products: count("unit_id", p.id) }))}
    toConfirm={states.filter(s => s === "a_confirmer").length} missing={states.filter(s => s === "absent").length} />
}
