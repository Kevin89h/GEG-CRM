import { createCompanyClient, getCompanyName } from "@/lib/company"
import { createAdminClient } from "@/lib/supabase/admin"
import { hasPermission, requireSchemaPage } from "@/lib/access"
import { fetchAll } from "@/lib/fetch-all"
import FusionClient, { type MergeRow, type MergeSheet } from "./FusionClient"

// Merging of duplicate sheets of the ACTIVE company: Admin and Super admin (page rule "catalogue.fusion"). Costs only with "stock.valeur".
export default async function FusionPage({ params, searchParams }: { params: Promise<{ locale: string }>; searchParams: Promise<{ garder?: string; doublon?: string }> }) {
  const [{ locale }, sp] = await Promise.all([params, searchParams])
  const { db, schema } = await createCompanyClient()
  await requireSchemaPage(schema)
  type P = { id: string; product_code: string | null; name: string; reference: string | null; brand: string | null; packaging: string | null; packaging_other: string | null; grade: string | null; is_active: boolean; merged_into: string | null }
  type M = { id: string; number: string; keep_id: string; drop_id: string; reason: string; created_by: string; created_at: string }
  const [products, merges, { data: profiles }, company, seeValue, { data: money }] = await Promise.all([
    fetchAll<P>(() => db.from("products").select("id, product_code, name, reference, brand, packaging, packaging_other, grade, is_active, merged_into").order("name").order("id")),
    fetchAll<M>(() => db.from("product_merges").select("id, number, keep_id, drop_id, reason, created_by, created_at").order("created_at", { ascending: false }).order("id")),
    createAdminClient().from("profiles").select("id, full_name, email"), getCompanyName(schema), hasPermission("stock.valeur"),
    createAdminClient().from("companies").select("currency").eq("schema_name", schema).maybeSingle(),
  ])
  const label = new Map(products.map(p => [p.id, [p.product_code, p.name].filter(Boolean).join(" - ")])), who = new Map((profiles ?? []).map(p => [p.id, p.full_name || (p.email ?? "").split("@")[0]]))
  const sheets: MergeSheet[] = products.filter(p => !p.merged_into).map(p => ({ id: p.id, name: p.is_active ? p.name : `${p.name} (désactivée)`, code: p.product_code, reference: p.reference, brand: p.brand, packaging: [p.grade, p.packaging === "Autre" ? p.packaging_other : p.packaging].filter(Boolean).join(" · ") || null }))
  const history: MergeRow[] = merges.map(m => ({ id: m.id, number: m.number, at: m.created_at, keepId: m.keep_id, keep: label.get(m.keep_id) ?? "-", dropId: m.drop_id, drop: label.get(m.drop_id) ?? "-", reason: m.reason, user: who.get(m.created_by) ?? "-" }))
  const known = (id?: string) => (sheets.some(s => s.id === id) ? id! : null)
  return <FusionClient locale={locale} company={company} currency={(money?.currency as string) ?? "GNF"} sheets={sheets} history={history} seeValue={seeValue} initialKeep={known(sp.garder)} initialDrop={known(sp.doublon)} />
}
