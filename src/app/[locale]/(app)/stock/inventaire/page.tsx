import { createCompanyClient } from "@/lib/company"
import { getAccess } from "@/lib/access"
import { fetchAll, joinOne } from "@/lib/fetch-all"
import { depotLabel } from "@/lib/depots"
import { loadPickProducts } from "@/lib/stock-pick"
import InventaireClient, { type Session } from "./InventaireClient"
import SessionClient, { type CountRow } from "./SessionClient"

// AR-3 (décision GEG du 03/12/2026) : inventaires mensuels obligatoires par dépôt, intermédiaires possibles.
// Session → comptage à l'aveugle → comparaison → recomptage et justification → validation par un Admin ou
// Super admin DISTINCT de la personne qui a compté ou recompté → ajustement → PV. Toutes les étapes sont contrôlées par la base.
// Un ajustement (30/12/2026) est une session « ajustement », saisie par un Admin et validée ou refusée par un autre.
export default async function InventairePage({ searchParams }: { searchParams: Promise<{ session?: string; nouveau?: string; produit?: string; depot?: string }> }) {
  const { session: sessionId, nouveau, produit, depot } = await searchParams
  const me = (await getAccess())?.userId
  const { db } = await createCompanyClient()

  const [allWarehouses, sessions, products, picks, { data: profiles }] = await Promise.all([
    fetchAll<{ id: string; name: string; kind: string; is_active: boolean }>(() => db.from("warehouses").select("id, name, kind, is_active").order("name").order("id")),
    fetchAll<Record<string, unknown>>(() => db.from("inventory_sessions").select("id, number, warehouse_id, kind, period, scope, status, created_by, created_at, submitted_at, submitted_by, validated_by, validated_at, cancelled_by, cancel_reason, notes")
      .order("created_at", { ascending: false }).order("id")),
    fetchAll<{ id: string; name: string; product_code: string | null; brand: string | null; packaging: string | null; packaging_other: string | null; category: unknown }>(() => db.from("products").select("id, name, product_code, brand, packaging, packaging_other, category:product_categories(name)").order("id")),
    loadPickProducts(db),
    db.schema("public").from("profiles").select("id, full_name, email"),
  ])

  // names of every depot (an inactive one keeps its history), but a new count only in an active physical depot
  const warehouses = allWarehouses.filter(w => w.is_active && w.kind === "physical").map(w => ({ id: w.id, name: depotLabel(w.name) }))
  const who = new Map(((profiles ?? []) as { id: string; full_name: string | null; email: string | null }[]).map(p => [p.id, p.full_name || (p.email ?? "").split("@")[0]]))
  const whName = new Map(allWarehouses.map(w => [w.id, depotLabel(w.name, w.kind)]))
  const list: Session[] = sessions.map(s => ({
    id: s.id as string, number: (s.number as string | null) ?? null, warehouse: whName.get(s.warehouse_id as string) ?? "-",
    kind: s.kind as string, period: (s.period as string | null) ?? null, scope: s.scope as string, status: s.status as string,
    createdBy: who.get(s.created_by as string) ?? "", createdAt: s.created_at as string,
    validatedBy: s.validated_by ? who.get(s.validated_by as string) ?? "" : null, validatedAt: (s.validated_at as string | null) ?? null, notes: (s.notes as string | null) ?? null,
    cancelledBy: s.cancelled_by ? who.get(s.cancelled_by as string) ?? "" : null, cancelReason: (s.cancel_reason as string | null) ?? null,
  }))

  // Contrôle mensuel : dépôts sans inventaire validé ce mois-ci
  const month = new Date().toISOString().slice(0, 7)
  const doneThisMonth = new Set(list.filter(s => s.status === "valide" && s.kind === "mensuel" && s.period === month).map(s => s.warehouse))
  const missingMonthly = warehouses.filter(w => !doneThisMonth.has(w.name)).map(w => w.name)

  let current: { session: Session; rows: CountRow[]; author: boolean; counted: boolean } | null = null
  const sel = list.find(s => s.id === sessionId)
  if (sel) {
    const counts = await fetchAll<Record<string, unknown>>(() => db.from("inventory_counts")
      .select("id, product_id, counted, recount, theoretical, justification, counted_by, recounted_by").eq("session_id", sel.id).order("id"))
    const prod = new Map(products.map(p => [p.id, p]))
    const blind = sel.status === "comptage"   // comptage à l'aveugle : le stock théorique n'est jamais envoyé au navigateur
    const rows: CountRow[] = counts.map(c => {
      const p = prod.get(c.product_id as string)
      return {
        productId: c.product_id as string, name: p?.name ?? "-", code: p?.product_code ?? null, brand: p?.brand ?? null,
        packaging: (p?.packaging === "Autre" ? p.packaging_other : p?.packaging) ?? null, category: joinOne(p?.category as { name: string } | null)?.name ?? null,
        counted: c.counted == null ? null : Number(c.counted), recount: c.recount == null ? null : Number(c.recount),
        theoretical: blind || c.theoretical == null ? null : Number(c.theoretical),
        justification: (c.justification as string | null) ?? null, countedBy: c.counted_by ? who.get(c.counted_by as string) ?? "" : null,
      }
    }).sort((a, b) => a.name.localeCompare(b.name))
    const raw = sessions.find(s => s.id === sel.id)!
    current = { session: sel, rows, author: raw.created_by === me || raw.submitted_by === me, counted: raw.created_by === me || raw.submitted_by === me || counts.some(c => c.counted_by === me || c.recounted_by === me) }
  }

  if (current) return <SessionClient key={`${current.session.id}|${current.session.status}`} {...current} />
  return (
    <InventaireClient
      key={`${nouveau ?? ""}|${produit ?? ""}|${depot ?? ""}`}
      openNew={nouveau === "1"} initialProduct={picks.some(p => p.id === produit) ? produit! : null} initialDepot={warehouses.some(w => w.id === depot) ? depot! : ""}
      warehouses={warehouses} products={picks} sessions={list} missingMonthly={missingMonthly}
    />
  )
}
