import { createCompanyClient, getCompanySchema } from "@/lib/company"
import { createClient as createAdminClient } from "@supabase/supabase-js"
import MouvementsClient from "./MouvementsClient"

// S-16 : tout l'historique est consultable — filtre par type et pagination faits par la base, total réel affiché
const PAGE_SIZE = 200
const TYPES = ["in", "out", "transfer", "adjustment", "damaged", "lost", "destroyed"]

export default async function MouvementsPage({ searchParams }: { searchParams: Promise<{ type?: string; page?: string }> }) {
  const sp = await searchParams
  const type = TYPES.includes(sp.type ?? "") ? sp.type! : null
  const page = Math.max(1, parseInt(sp.page ?? "1") || 1)
  const schema = await getCompanySchema()
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY

  const adminRaw = serviceKey
    ? createAdminClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, serviceKey)
    : null
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const adminDb = adminRaw ? (adminRaw as any).schema(schema) : null

  const { db } = await createCompanyClient()
  const queryDb = adminDb ?? db

  let q = queryDb
    .from("stock_moves")
    .select("id, type, quantity, created_at, notes, reference, user_id, product_id, from_warehouse_id, to_warehouse_id", { count: "exact" })
  if (type) q = q.eq("type", type)
  const { data: moves, error, count } = await q
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .range((page - 1) * PAGE_SIZE, page * PAGE_SIZE - 1)

  if (error) console.error("stock_moves error:", error.message)

  // Charger produits et entrepots separement
  const productIds = [...new Set((moves ?? []).map((m: { product_id?: string }) => m.product_id).filter(Boolean))]
  const warehouseIds = [...new Set([
    ...(moves ?? []).map((m: { from_warehouse_id?: string }) => m.from_warehouse_id),
    ...(moves ?? []).map((m: { to_warehouse_id?: string }) => m.to_warehouse_id),
  ].filter(Boolean))]

  const [{ data: products }, { data: warehouses }] = await Promise.all([
    productIds.length > 0 ? queryDb.from("products").select("id, name, reference, unit:units(name)").in("id", productIds) : { data: [] },
    warehouseIds.length > 0 ? queryDb.from("warehouses").select("id, name").in("id", warehouseIds) : { data: [] },
  ])

  const prodMap = Object.fromEntries((products ?? []).map((p: { id: string }) => [p.id, p]))
  const whMap = Object.fromEntries((warehouses ?? []).map((w: { id: string }) => [w.id, w]))

  // Recuperer les emails depuis auth.users
  const userIds = [...new Set((moves ?? []).map((m: { user_id?: string }) => m.user_id).filter(Boolean))]
  let userMap: Record<string, string> = {}
  if (userIds.length > 0 && adminRaw) {
    const { data: users } = await adminRaw.auth.admin.listUsers({ perPage: 1000 })
    userMap = Object.fromEntries(
      (users?.users ?? [])
        .filter(u => userIds.includes(u.id))
        .map(u => [u.id, u.email ?? u.id])
    )
  }

  const movesWithUser = (moves ?? []).map((m: { user_id?: string; product_id?: string; from_warehouse_id?: string; to_warehouse_id?: string }) => ({
    ...m,
    created_by: m.user_id ? (userMap[m.user_id] ?? m.user_id) : null,
    product: m.product_id ? prodMap[m.product_id] ?? null : null,
    from_warehouse: m.from_warehouse_id ? whMap[m.from_warehouse_id] ?? null : null,
    to_warehouse: m.to_warehouse_id ? whMap[m.to_warehouse_id] ?? null : null,
  }))

  return <MouvementsClient moves={movesWithUser} total={count ?? movesWithUser.length} page={page} pageSize={PAGE_SIZE} type={type} />
}
