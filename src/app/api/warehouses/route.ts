import { NextResponse } from "next/server"
import { createCompanyClient } from "@/lib/company"
import { createAdminClient } from "@/lib/supabase/admin"
import { errorResponse, requirePermission } from "@/lib/access"
import { depotLabel } from "@/lib/depots"

// Depots of the ACTIVE company ("stock.entrepots"). Every change is journalised by the database (table audit_events).
// A depot is never deleted: it is deactivated, only when it is empty and no operation is under way, and its history stays.
const txt = (v: unknown) => (v == null ? null : String(v).trim() || null)
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any
const refusal = (error: string, status = 409) => NextResponse.json({ error }, { status })

async function sameName(db: Db, name: string, except?: string) {
  const { data } = await db.from("warehouses").select("id, name, kind")
  const n = (s: string) => depotLabel(s).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
  return ((data ?? []) as { id: string; name: string; kind: string }[]).find(w => w.kind === "physical" && w.id !== except && n(w.name) === n(name))
}
async function confirmAddress(schema: string, id: string, name: string, address: string | null) {
  await createAdminClient().rpc("audit_log_event", {
    p_company: schema, p_module: "stock", p_action: "adresse_confirmee", p_entity_type: "warehouse_address", p_entity_id: id, p_label: name, p_details: { address },
  })
}

export async function POST(req: Request) {
  try {
    const { db, schema } = await createCompanyClient()
    await requirePermission("stock.entrepots", schema)
    const b = await req.json()
    const name = txt(b.name)
    if (!name) return refusal("Le nom du dépôt est obligatoire", 400)
    const same = await sameName(db, name)
    if (same) return refusal(`Le dépôt « ${depotLabel(same.name)} » existe déjà : modifiez-le ou réactivez-le.`)
    const { data, error } = await db.from("warehouses").insert([{ name, city: txt(b.city), address: txt(b.address), is_active: true }]).select("id").single()
    if (error || !data) return refusal(error?.message ?? "Création impossible", 400)
    if (b.address_confirmed && txt(b.address)) await confirmAddress(schema, data.id, name, txt(b.address))
    return NextResponse.json({ ok: true, id: data.id })
  } catch (err) {
    return errorResponse(err)
  }
}

export async function PATCH(req: Request) {
  try {
    const { db, schema } = await createCompanyClient()
    await requirePermission("stock.entrepots", schema)
    const b = await req.json()
    const { data: w } = await db.from("warehouses").select("id, name, kind, is_active").eq("id", b.id ?? "").maybeSingle()
    if (!w) return refusal("Dépôt introuvable", 404)
    if (w.kind !== "physical") return refusal("Cet emplacement (isolement ou livraison directe) est géré par le CRM et ne se modifie pas ici")
    const patch: Record<string, unknown> = {}
    if ("name" in b) {
      const name = txt(b.name)
      if (!name) return refusal("Le nom du dépôt est obligatoire", 400)
      const same = await sameName(db, name, w.id)
      if (same) return refusal(`Le nom « ${depotLabel(same.name)} » est déjà utilisé par un autre dépôt`)
      Object.assign(patch, { name, city: txt(b.city), ...("address" in b ? { address: txt(b.address) } : {}) })
    }
    if (typeof b.is_active === "boolean" && b.is_active !== w.is_active) {
      if (!b.is_active) {
        const busy = await openOperations(db, w.id)
        if (busy.length) return refusal(`Ce dépôt ne peut pas être désactivé : ${busy.join(", ")}.`)
      }
      patch.is_active = b.is_active
    }
    if (Object.keys(patch).length) {
      const { error } = await db.from("warehouses").update(patch).eq("id", w.id)
      if (error) return refusal(error.message)
    }
    if (b.address_confirmed && patch.address) await confirmAddress(schema, w.id, String(patch.name ?? w.name), patch.address as string)
    return NextResponse.json({ ok: true })
  } catch (err) {
    return errorResponse(err)
  }
}

/** What prevents a deactivation: stock (the database refuses it too) and operations not finished in this depot. */
async function openOperations(db: Db, id: string): Promise<string[]> {
  const count = async (table: string, statuses: string[], column = "warehouse_id") => {
    const { count: n, error } = await db.from(table).select("id", { count: "exact", head: true }).eq(column, id).in("status", statuses)
    if (error) throw new Error(error.message)
    return n ?? 0
  }
  const [{ data: levels }, out, into, inv, cons, scrap, back, sup, exc, bl] = await Promise.all([
    db.from("stock_levels").select("quantity").eq("warehouse_id", id).neq("quantity", 0),
    count("stock_transfers", ["draft", "in_transit", "partially_received", "gap_pending"], "from_warehouse_id"),
    count("stock_transfers", ["draft", "in_transit", "partially_received", "gap_pending"], "to_warehouse_id"),
    count("inventory_sessions", ["comptage", "a_valider"]), count("internal_consumptions", ["brouillon"]), count("stock_scraps", ["brouillon"]),
    count("customer_returns", ["brouillon"]), count("supplier_returns", ["brouillon"]), count("stock_exceptional_moves", ["brouillon"]),
    db.from("delivery_note_lines").select("id, delivery_notes!inner(status)", { count: "exact", head: true }).eq("warehouse_id", id).not("delivery_notes.status", "in", "(delivered,cancelled)")
      .then((r: { count: number | null }) => r.count ?? 0),
  ])
  const units = ((levels ?? []) as { quantity: number }[]).reduce((s, l) => s + Number(l.quantity), 0)
  const say = (n: number, one: string) => (n ? [`${n} ${one}`] : [])
  return [
    ...((levels ?? []).length ? [`il contient encore ${units.toLocaleString("fr")} unité(s) sur ${levels!.length} produit(s)`] : []),
    ...say(out + into, "transfert(s) non terminé(s)"), ...say(inv, "inventaire(s) en cours"), ...say(bl, "ligne(s) de bon de livraison en préparation"),
    ...say(cons, "sortie(s) interne(s) en brouillon"), ...say(scrap, "mise(s) au rebut en brouillon"), ...say(back + sup, "retour(s) en brouillon"), ...say(exc, "mouvement(s) exceptionnel(s) à valider"),
  ]
}
