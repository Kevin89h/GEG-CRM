import { NextRequest, NextResponse } from "next/server"
import { createCompanyClient } from "@/lib/company"
import { errorResponse, requireUser } from "@/lib/access"
import { loadTerms, logEvent, refuse } from "@/lib/purchase-server"
import { COST_TYPES, costLabel } from "@/lib/purchase"

// POST { type, label, amount, currency, billed_by_supplier } — adds a fee ("achats.modifier"). Real fees often arrive after
// the validation or the reception (AR-6: provisional then final cost): allowed until the costs are final, always traced.
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params
    const access = await requireUser()
    const body = await req.json()
    const { db } = await createCompanyClient()
    const { data: order } = await db.from("purchase_orders").select("status, costs_final, currency").eq("id", id).maybeSingle()
    if (!order) return refuse("Commande introuvable", 404)
    if (order.status === "cancelled") return refuse("Commande annulée : ses frais ne sont plus modifiables")
    if (order.costs_final) return refuse("Les coûts de cette commande sont définitifs : ils ne sont plus modifiables")
    if (!COST_TYPES.some(c => c.value === body.type)) return refuse("Choisissez la nature du frais", 400)
    if (!(Number(body.amount) > 0)) return refuse("Saisissez un montant supérieur à zéro", 400)
    const row = { type: body.type, label: String(body.label ?? "").trim().slice(0, 120) || costLabel(body.type), amount: Number(body.amount), currency: body.currency || order.currency }
    const { data, error } = await db.from("purchase_costs").insert([{ ...row, order_id: id, created_by: access.userId }]).select("*").single()
    if (error) return refuse(error.message, 400)
    if (body.billed_by_supplier === true) {
      const terms = await loadTerms(db, id)
      await logEvent(db, id, "terms", { ...terms, supplier_cost_ids: [...terms.supplier_cost_ids, data.id] }, access.userId)
    }
    if (!["draft", "sent"].includes(order.status)) await logEvent(db, id, "cost_change", { added: row }, access.userId)
    return NextResponse.json(data)
  } catch (err) {
    return errorResponse(err)
  }
}
