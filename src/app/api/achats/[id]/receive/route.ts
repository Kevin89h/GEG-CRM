import { NextRequest, NextResponse } from "next/server"
import { nextReceptionNumber } from "@/lib/numbering"
import { createSchemaClient } from "@/lib/supabase/admin"
import { getCompanySchema } from "@/lib/company"
import { errorResponse, requirePermission, requireSchemaAccess } from "@/lib/access"
import { stockEngine } from "@/lib/stock-engine"
import { refuse } from "@/lib/purchase-server"

interface ReceptionLine {
  order_line_id: string
  quantity: number
  warehouse_id: string | null
  /** M3: client invoice line, for a direct supplier → customer delivery ("Livraison directe" location) */
  invoice_line_id?: string | null
  /** quantity already received that the user had on screen */
  already_received?: number
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// POST { request_id, date, receptionLines, supplier_bl, supplier_bl_date, reserves } — receives a purchase order
// ("achats.receptionner"). One database transaction (achat_receptionner): order locked, each quantity capped by what
// REMAINS to receive, services without stock, reception + moves + levels + quantities + status written together.
// Recorded once only: the request number is the primary key of an event written first, so a double click, a replay or a
// slow connection can never receive the goods twice.
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params
    const schema = await getCompanySchema()
    const access = await requireSchemaAccess(schema)
    await requirePermission("achats.receptionner", schema)
    const db = createSchemaClient(schema)
    const body = await req.json()
    const lines = ((Array.isArray(body.receptionLines) ? body.receptionLines : []) as ReceptionLine[]).filter(l => Number(l.quantity) !== 0)
    if (!lines.length) return refuse("Saisissez au moins une quantité reçue", 400)
    if (!UUID.test(String(body.request_id ?? ""))) return refuse("Demande de réception invalide : rechargez la page", 400)
    const today = new Date().toISOString().slice(0, 10)
    const date = String(body.date ?? "")
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date > today) return refuse("La date de réception est obligatoire et ne peut pas être dans le futur", 400)

    const { data: po } = await db.from("purchase_orders").select("number").eq("id", id).maybeSingle()
    if (!po) return refuse("Commande introuvable dans cette société", 404)

    // what the user saw must still be true: another person may have received in the meantime
    const { data: current } = await db.from("purchase_order_lines").select("id, description, qty_received").eq("order_id", id)
    for (const l of lines) {
      const c = (current ?? []).find(x => x.id === l.order_line_id)
      if (c && l.already_received !== undefined && Number(c.qty_received ?? 0) !== Number(l.already_received)) {
        return refuse(`« ${c.description} » vient d'être réceptionné (${Number(c.qty_received ?? 0)} reçu(s) au total). Rechargez la commande avant de recommencer.`)
      }
    }
    // an isolated location is never a normal reception depot (AR-5)
    const whIds = [...new Set(lines.map(l => l.warehouse_id).filter(Boolean))] as string[]
    const { data: whs } = whIds.length ? await db.from("warehouses").select("id, name, kind").in("id", whIds) : { data: [] }
    const isolated = (whs ?? []).find(w => w.kind === "isolated")
    if (isolated) return refuse(`« ${isolated.name} » est un emplacement d'isolement : une réception se fait dans un dépôt`, 400)

    const text = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) || null : null)
    const details = { date, supplier_bl: text(body.supplier_bl, 80), supplier_bl_date: text(body.supplier_bl_date, 10), reserves: text(body.reserves, 2000) }
    const { error: claim } = await db.from("purchase_order_events").insert([{ id: body.request_id, order_id: id, event_type: "reception_request", payload: { ...details, state: "en_cours" }, user_id: access.userId }])
    if (claim) {
      if (claim.code !== "23505") return refuse(claim.message, 400)
      const { data: previous } = await db.from("purchase_order_events").select("payload").eq("id", body.request_id).maybeSingle()
      const n = (previous?.payload as { number?: string } | null)?.number
      return refuse(n ? `Cette réception est déjà enregistrée : ${n}. Rien n'a été ajouté une seconde fois.` : "Cette réception est déjà en cours d'enregistrement. Rien n'a été ajouté une seconde fois.")
    }

    const r = await stockEngine<{ reception_id: string; number: string; status: string }>(db, "achat_receptionner", {
      p_order: id,
      p_number: await nextReceptionNumber(db),
      // no cost in the label of the move: it is read by people who may not see costs (AR-16)
      p_lines: lines.map(l => ({ order_line_id: l.order_line_id, quantity: Number(l.quantity), unit_price: 0, warehouse_id: l.warehouse_id ?? null, invoice_line_id: l.invoice_line_id ?? null, notes: `Réception ${po.number}` })),
      p_user: access.userId,
    })
    if (!r.ok) {
      await db.from("purchase_order_events").update({ payload: { ...details, state: "refusee" } }).eq("id", body.request_id)
      return r.response
    }
    const receptionId = r.data.reception_id
    await db.from("purchase_order_events").update({ payload: { ...details, state: "faite", reception_id: receptionId, number: r.data.number } }).eq("id", body.request_id)

    // unit cost of the reception, computed by the database (AR-6): kept on the line and as the last cost of the sheet
    const [{ data: received }, { data: company }] = await Promise.all([
      db.from("purchase_reception_lines").select("id, product_id, cost_unit").eq("reception_id", receptionId),
      db.schema("public").from("companies").select("currency").eq("schema_name", schema).maybeSingle(),
    ])
    for (const l of (received ?? []) as { id: string; product_id: string | null; cost_unit: number | null }[]) {
      if (l.cost_unit == null) continue
      await db.from("purchase_reception_lines").update({ unit_price: l.cost_unit }).eq("id", l.id)
      if (l.product_id && company?.currency) await db.from("products").update({ buy_price: l.cost_unit, buy_price_currency: company.currency }).eq("id", l.product_id)
    }
    return NextResponse.json({ ok: true, receptionId, receptionNumber: r.data.number, status: r.data.status, orderNumber: po.number })
  } catch (err) {
    return errorResponse(err)
  }
}
