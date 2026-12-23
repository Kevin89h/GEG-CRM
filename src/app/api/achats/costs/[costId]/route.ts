import { NextRequest, NextResponse } from "next/server"
import { createCompanyClient } from "@/lib/company"
import { errorResponse, requireUser } from "@/lib/access"
import { logEvent, refuse } from "@/lib/purchase-server"

// DELETE — removes a fee ("achats.modifier"), until the costs are final; traced once the order is validated.
export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ costId: string }> }) {
  try {
    const { costId } = await params
    const access = await requireUser()
    const { db } = await createCompanyClient()
    const { data: cost } = await db.from("purchase_costs").select("*").eq("id", costId).maybeSingle()
    if (!cost) return refuse("Frais introuvable", 404)
    const { data: order } = await db.from("purchase_orders").select("status, costs_final").eq("id", cost.order_id).maybeSingle()
    if (order?.status === "cancelled") return refuse("Commande annulée : ses frais ne sont plus modifiables")
    if (order?.costs_final) return refuse("Les coûts de cette commande sont définitifs : ils ne sont plus modifiables")
    const { error } = await db.from("purchase_costs").delete().eq("id", costId)
    if (error) return refuse(error.message, 400)
    if (!["draft", "sent"].includes(order?.status ?? "")) {
      await logEvent(db, cost.order_id, "cost_change", { removed: { type: cost.type, label: cost.label, amount: cost.amount, currency: cost.currency } }, access.userId)
    }
    return NextResponse.json({ ok: true })
  } catch (err) {
    return errorResponse(err)
  }
}
