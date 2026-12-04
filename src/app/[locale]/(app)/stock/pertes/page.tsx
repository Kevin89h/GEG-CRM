import { createCompanyClient, getCompanySchema } from "@/lib/company"
import { hasPermission } from "@/lib/access"
import { createAdminClient } from "@/lib/supabase/admin"
import PertesClient from "./PertesClient"

interface Move {
  id: string
  type: string
  quantity: number
  notes: string | null
  unit_cost: number | null
  created_at: string
  from_warehouse_id: string | null
  product: { name: string; reference: string | null } | null
  from_warehouse: { name: string } | null
}

export default async function PertesPage() {
  const { db } = await createCompanyClient()
  // AR-16 : la valeur des pertes n'est envoyée qu'aux détenteurs de « stock.valeur » ; S-12 : devise de la société active
  const schema = await getCompanySchema()
  const [seeValue, { data: company }] = await Promise.all([
    hasPermission("stock.valeur"),
    createAdminClient().from("companies").select("currency").eq("schema_name", schema).maybeSingle(),
  ])
  const cleanNotes = (notes: string | null) => {
    if (seeValue || !notes) return notes
    try { const n = JSON.parse(notes); if (n && typeof n === "object") { delete n.valeur_unitaire; return JSON.stringify(n) } } catch { /* texte libre */ }
    return notes
  }

  const { data: moves } = await db
    .from("stock_moves")
    .select("id, type, quantity, notes, unit_cost, created_at, from_warehouse_id, product:products(name, reference), from_warehouse:warehouses!from_warehouse_id(name)")
    .in("type", ["damaged", "lost", "destroyed"])
    .order("created_at", { ascending: false })

  return <PertesClient currency={(company as { currency: string | null } | null)?.currency ?? ""} moves={(moves ?? []).map((m: Record<string, unknown>) => ({
    id: m.id as string,
    type: m.type as string,
    quantity: m.quantity as number,
    notes: cleanNotes(m.notes as string | null),
    unit_cost: seeValue && m.unit_cost != null ? Number(m.unit_cost) : null,
    created_at: m.created_at as string,
    from_warehouse_id: m.from_warehouse_id as string | null,
    product: m.product as { name: string; reference: string | null } | null,
    from_warehouse: m.from_warehouse as { name: string } | null,
  }))} />
}
