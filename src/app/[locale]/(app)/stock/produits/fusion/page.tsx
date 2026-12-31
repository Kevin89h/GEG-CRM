import { createCompanyClient, getCompanyName } from "@/lib/company"
import { createAdminClient } from "@/lib/supabase/admin"
import { getAccess, hasPermission, requireSchemaPage } from "@/lib/access"
import { fetchAll } from "@/lib/fetch-all"
import FusionClient, { type MergeRequest, type MergeRow, type MergeSheet } from "./FusionClient"

// Merging of duplicate sheets of the ACTIVE company: Admin and Super admin (page rule "catalogue.fusion"). One Admin asks, another one validates. Costs only with "stock.valeur".
export default async function FusionPage({ params, searchParams }: { params: Promise<{ locale: string }>; searchParams: Promise<{ garder?: string; doublon?: string }> }) {
  const [{ locale }, sp] = await Promise.all([params, searchParams])
  const { db, schema } = await createCompanyClient()
  await requireSchemaPage(schema)
  type P = { id: string; product_code: string | null; name: string; reference: string | null; brand: string | null; packaging: string | null; packaging_other: string | null; grade: string | null; is_active: boolean; merged_into: string | null }
  type M = { id: string; number: string; keep_id: string; drop_id: string; reason: string; created_by: string; created_at: string; requested_by: string | null }
  type R = { id: string; number: string; keep_id: string; drop_id: string; reason: string; status: string; created_by: string; created_at: string; decided_by: string | null; decided_at: string | null; decision_note: string | null }
  const [products, merges, { data: profiles }, company, seeValue, { data: money }, asked, access] = await Promise.all([
    fetchAll<P>(() => db.from("products").select("id, product_code, name, reference, brand, packaging, packaging_other, grade, is_active, merged_into").order("name").order("id")),
    fetchAll<M>(() => db.from("product_merges").select("id, number, keep_id, drop_id, reason, created_by, created_at, requested_by").order("created_at", { ascending: false }).order("id")),
    createAdminClient().from("profiles").select("id, full_name, email"), getCompanyName(schema), hasPermission("stock.valeur"),
    createAdminClient().from("companies").select("currency").eq("schema_name", schema).maybeSingle(),
    fetchAll<R>(() => db.from("product_merge_requests").select("id, number, keep_id, drop_id, reason, status, created_by, created_at, decided_by, decided_at, decision_note").neq("status", "validee").order("created_at").order("id")), getAccess(),
  ])
  const label = new Map(products.map(p => [p.id, [p.product_code, p.name].filter(Boolean).join(" - ")])), who = new Map((profiles ?? []).map(p => [p.id, p.full_name || (p.email ?? "").split("@")[0]]))
  const sheets: MergeSheet[] = products.filter(p => !p.merged_into).map(p => ({ id: p.id, name: p.is_active ? p.name : `${p.name} (désactivée)`, code: p.product_code, reference: p.reference, brand: p.brand, packaging: [p.grade, p.packaging === "Autre" ? p.packaging_other : p.packaging].filter(Boolean).join(" · ") || null }))
  const pair = (x: { id: string; number: string; keep_id: string; drop_id: string; reason: string }) => ({ id: x.id, number: x.number, keepId: x.keep_id, keep: label.get(x.keep_id) ?? "-", dropId: x.drop_id, drop: label.get(x.drop_id) ?? "-", reason: x.reason })
  const name = (id: string | null) => (id ? who.get(id) ?? "-" : "-")
  const requests: MergeRequest[] = asked.filter(r => r.status === "a_valider").map(r => ({ ...pair(r), at: r.created_at, user: name(r.created_by), mine: r.created_by === access?.userId }))
  const history: MergeRow[] = [
    ...merges.map(m => ({ ...pair(m), status: "Fusionnée", at: m.created_at, user: name(m.requested_by ?? m.created_by), second: m.requested_by ? name(m.created_by) : "-", note: m.requested_by ? null : "Avant la double validation" })),
    ...asked.filter(r => r.status !== "a_valider").map(r => ({ ...pair(r), status: r.status === "refusee" ? "Refusée" : "Annulée", at: r.decided_at ?? r.created_at, user: name(r.created_by), second: name(r.decided_by), note: r.decision_note })),
  ]
  const known = (id?: string) => (sheets.some(s => s.id === id) ? id! : null)
  return <FusionClient locale={locale} company={company} currency={(money?.currency as string) ?? "GNF"} sheets={sheets} requests={requests} history={history} seeValue={seeValue} initialKeep={known(sp.garder)} initialDrop={known(sp.doublon)} />
}
