import { createCompanyClient, getCompanyName } from "@/lib/company"
import { requireSchemaPage } from "@/lib/access"
import { fetchAll, joinOne } from "@/lib/fetch-all"
import { CATEGORY_COLS, loadPackagings, loadValues } from "@/lib/catalog-identity"
import { GRADE, sortValues, type CatalogValue, type Category, type GradeList } from "@/lib/catalog-refs"
import { packagingState } from "@/lib/product-labels"
import UnitesClient from "./UnitesClient"

// Controlled lists of the catalogue of the ACTIVE company, Admin and Super admin only (GEG 30/12/2026, page rule "catalogue.referentiels")
export default async function ReferentielsPage({ params, searchParams }: { params: Promise<{ locale: string }>; searchParams: Promise<{ liste?: string }> }) {
  const [{ locale }, { liste }] = await Promise.all([params, searchParams])
  const { db, schema } = await createCompanyClient()
  await requireSchemaPage(schema)
  type P = { id: string; category_id: string | null; subcategory_id: string | null; unit_id: string | null; product_type: string | null; packaging: string | null; brand: string | null; grade: string | null; unit: unknown }
  const [categories, values, packagings, products, company] = await Promise.all([
    fetchAll<Category & { merged_into: string | null }>(() => db.from("product_categories").select(`${CATEGORY_COLS}, merged_into`).order("name").order("id")), loadValues(db, true), loadPackagings(db, true),
    fetchAll<P>(() => db.from("products").select("id, category_id, subcategory_id, unit_id, product_type, packaging, brand, grade, unit:units!products_unit_id_fkey(name, kind)").is("merged_into", null).order("id")), getCompanyName(schema),
  ])
  const count = (k: "category_id" | "subcategory_id" | "unit_id", id: string) => products.filter(p => p[k] === id).length
  const low = (s: string | null) => (s ?? "").trim().toLowerCase()
  const used = (v: CatalogValue) => v.list === "marque" ? products.filter(p => low(p.brand) === low(v.name)).length : v.list === "contenant" ? packagings.filter(p => p.kind === v.cle).length
    : v.list === "contenance" ? packagings.filter(p => p.capacity != null && Number(p.capacity) === Number(v.capacity) && p.measure === v.measure).length : v.list === "mesure" ? 0 : products.filter(p => p.grade === GRADE[v.list as GradeList].prefix + v.name).length
  const states = products.map(p => { const u = joinOne(p.unit as { name: string; kind: string | null } | null); return packagingState(p.product_type, u?.kind, p.packaging, u?.name) })
  return <UnitesClient locale={locale} company={company} initialTab={liste ?? ""}
    categories={categories.filter(c => !c.merged_into).map(({ merged_into: _, ...c }) => ({ ...c, products: count(c.parent_id ? "subcategory_id" : "category_id", c.id), merged: categories.filter(m => m.merged_into === c.id).map(m => m.name) }))}
    values={sortValues(values.map(v => ({ ...v, used: used(v) })))} packagings={packagings.map(p => ({ ...p, products: count("unit_id", p.id) }))}
    toConfirm={states.filter(s => s === "a_confirmer").length} missing={states.filter(s => s === "absent").length} />
}
