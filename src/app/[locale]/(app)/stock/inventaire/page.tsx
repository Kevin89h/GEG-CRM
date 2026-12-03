import { createCompanyClient } from "@/lib/company"
import InventaireClient, { type Session, type CountRow } from "./InventaireClient"

// AR-3 (décision GEG du 03/12/2026) : inventaires mensuels obligatoires par dépôt, intermédiaires possibles.
// Session → comptage à l'aveugle → comparaison → recomptage et justification → validation par un Admin ou
// Super admin DISTINCT de la personne qui a compté → ajustement → PV. Toutes les étapes sont contrôlées par la base.
export default async function InventairePage({ searchParams }: { searchParams: Promise<{ session?: string }> }) {
  const { session: sessionId } = await searchParams
  const { db } = await createCompanyClient()

  const [{ data: warehouses }, { data: sessions }, { data: products }, { data: profiles }] = await Promise.all([
    db.from("warehouses").select("id, name").eq("is_active", true).eq("kind", "physical").order("name"),
    db.from("inventory_sessions").select("id, number, warehouse_id, kind, period, scope, status, created_by, created_at, submitted_at, validated_by, validated_at")
      .order("created_at", { ascending: false }).limit(100),
    db.from("products").select("id, name, product_code, reference, product_type, is_active").not("product_type", "in", "(service,discount)").order("name"),
    db.schema("public").from("profiles").select("id, full_name, email"),
  ])

  const who = new Map(((profiles ?? []) as { id: string; full_name: string | null; email: string | null }[]).map(p => [p.id, p.full_name || p.email || ""]))
  const whName = new Map(((warehouses ?? []) as { id: string; name: string }[]).map(w => [w.id, w.name]))
  const list: Session[] = ((sessions ?? []) as Record<string, unknown>[]).map(s => ({
    id: s.id as string, number: (s.number as string | null) ?? null, warehouse: whName.get(s.warehouse_id as string) ?? "—",
    kind: s.kind as string, period: (s.period as string | null) ?? null, scope: s.scope as string, status: s.status as string,
    createdBy: who.get(s.created_by as string) ?? "", createdAt: s.created_at as string,
    validatedBy: s.validated_by ? who.get(s.validated_by as string) ?? "" : null, validatedAt: (s.validated_at as string | null) ?? null,
  }))

  // Contrôle mensuel : dépôts sans inventaire validé ce mois-ci
  const month = new Date().toISOString().slice(0, 7)
  const doneThisMonth = new Set(list.filter(s => s.status === "valide" && s.kind === "mensuel" && s.period === month).map(s => s.warehouse))
  const missingMonthly = ((warehouses ?? []) as { id: string; name: string }[]).filter(w => !doneThisMonth.has(w.name)).map(w => w.name)

  let current: { session: Session; rows: CountRow[] } | null = null
  const sel = list.find(s => s.id === sessionId)
  if (sel) {
    const { data: counts } = await db.from("inventory_counts")
      .select("id, product_id, counted, recount, theoretical, justification, counted_by").eq("session_id", sel.id)
    const prod = new Map(((products ?? []) as { id: string; name: string; product_code: string | null; reference: string | null }[]).map(p => [p.id, p]))
    const blind = sel.status === "comptage"   // comptage à l'aveugle : le stock théorique n'est jamais envoyé au navigateur
    const rows: CountRow[] = ((counts ?? []) as Record<string, unknown>[]).map(c => {
      const p = prod.get(c.product_id as string)
      return {
        productId: c.product_id as string, name: p?.name ?? "—", code: p?.product_code ?? p?.reference ?? null,
        counted: c.counted == null ? null : Number(c.counted), recount: c.recount == null ? null : Number(c.recount),
        theoretical: blind || c.theoretical == null ? null : Number(c.theoretical),
        justification: (c.justification as string | null) ?? null, countedBy: c.counted_by ? who.get(c.counted_by as string) ?? "" : null,
      }
    }).sort((a, b) => a.name.localeCompare(b.name))
    current = { session: sel, rows }
  }

  return (
    <InventaireClient
      warehouses={(warehouses ?? []) as { id: string; name: string }[]}
      products={((products ?? []) as { id: string; name: string; product_code: string | null; reference: string | null; is_active: boolean }[])
        .filter(p => p.is_active).map(p => ({ id: p.id, name: p.name, code: p.product_code ?? p.reference }))}
      sessions={list}
      current={current}
      missingMonthly={missingMonthly}
    />
  )
}
