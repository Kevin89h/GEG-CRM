import { notFound } from "next/navigation"
import { createCompanyClient } from "@/lib/company"
import { createAdminClient } from "@/lib/supabase/admin"
import { hasPermission } from "@/lib/access"
import { fetchAll, joinOne } from "@/lib/fetch-all"
import { depotLabel, depotPlace } from "@/lib/depots"
import { isStocked } from "@/lib/product-labels"
import { loadRegistry } from "@/lib/stock-registry"
import { loadTodo } from "@/lib/stock-todo"
import DepotClient, { type DepotProduct, type DepotSession } from "./DepotClient"

// Sheet of one depot, active or not: address, products and quantities, every move since the first one, operations under
// way, counts and adjustments. An address counts as confirmed only when somebody confirmed that very text (journal event
// "adresse_confirmee"); otherwise the screen only says « Adresse à confirmer », the recorded text is kept untouched.
export default async function DepotPage({ params }: { params: Promise<{ locale: string; id: string }> }) {
  const { locale, id } = await params
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound()
  const { db, schema } = await createCompanyClient()
  const { data: w } = await db.from("warehouses").select("id, name, city, address, kind, is_active").eq("id", id).maybeSingle()
  if (!w) notFound()
  const [seeValue, seeCounts, canValidate] = await Promise.all([hasPermission("stock.valeur"), hasPermission("stock.inventaire"), hasPermission("stock.inventaire_valider")])
  type Level = { quantity: number; product: unknown }
  type P = { id: string; name: string; product_code: string | null; brand: string | null; packaging: string | null; packaging_other: string | null; product_type: string; category: unknown }
  const [levels, moves, todo, sessions, { data: profiles }, { data: confirmed }, { data: company }] = await Promise.all([
    fetchAll<Level>(() => db.from("stock_levels").select("quantity, product:products(id, name, product_code, brand, packaging, packaging_other, product_type, category:product_categories(name))").eq("warehouse_id", id).neq("quantity", 0).order("id")),
    loadRegistry(db, { locale, seeValue }), loadTodo(db, locale),
    fetchAll<Record<string, string | null>>(() => db.from("inventory_sessions").select("id, number, kind, period, status, created_by, created_at, validated_by, validated_at").eq("warehouse_id", id).order("created_at", { ascending: false }).order("id")),
    db.schema("public").from("profiles").select("id, full_name, email"),
    createAdminClient().from("audit_events").select("new_values").eq("entity_type", "warehouse_address").eq("company", schema).eq("entity_id", id).order("id", { ascending: false }).limit(1),
    createAdminClient().from("companies").select("currency").eq("schema_name", schema).maybeSingle(),
  ])
  const who = new Map(((profiles ?? []) as { id: string; full_name: string | null; email: string | null }[]).map(p => [p.id, p.full_name || (p.email ?? "").split("@")[0]]))
  const all = levels.map(l => ({ q: Number(l.quantity), p: joinOne(l.product as P | null) })).filter(l => l.p) as { q: number; p: P }[]
  // same rule as the stock screen: an old quantity left on a sheet not followed in stock is not a physical unit
  const products: DepotProduct[] = all.filter(l => isStocked(l.p.product_type)).map(({ q, p }) => ({
    id: p.id, code: p.product_code, name: p.name, brand: p.brand, packaging: (p.packaging === "Autre" ? p.packaging_other : p.packaging) ?? null, category: joinOne(p.category as { name: string } | null)?.name ?? null, quantity: q,
  }))
  const recorded = (confirmed?.[0]?.new_values as { address?: string } | null)?.address
  const showCounts = seeCounts || canValidate
  return <DepotClient key={`${w.is_active}`} locale={locale} currency={(company?.currency as string) ?? "GNF"} seeValue={seeValue}
    depot={{ id: w.id, name: w.name, city: w.city, kind: w.kind, active: w.is_active, label: depotLabel(w.name, w.kind), place: depotPlace(w.name, w.city), address: w.address && recorded === w.address ? w.address : null }}
    products={products} serviceUnits={all.filter(l => !isStocked(l.p.product_type)).reduce((s, l) => s + l.q, 0)}
    moves={moves.filter(m => m.depotId === id)} todo={todo.filter(t => t.depotIds.includes(id))}
    sessions={showCounts ? sessions.map((s): DepotSession => ({ id: s.id!, number: s.number, kind: s.kind!, period: s.period, status: s.status!, by: who.get(s.created_by ?? "") ?? "-", at: s.created_at!, validatedBy: s.validated_by ? who.get(s.validated_by) ?? null : null, validatedAt: s.validated_at })) : null} />
}
