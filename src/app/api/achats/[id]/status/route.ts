import { NextRequest, NextResponse } from "next/server"
import { currentPerms } from "@/lib/current-perms"
import { allows } from "@/lib/permissions"
import { createCompanyClient } from "@/lib/company"
import { errorResponse, requireUser } from "@/lib/access"
import { dependencyRefusal, logEvent, refuse } from "@/lib/purchase-server"
import { OPEN_STATUSES } from "@/lib/purchase"

// PATCH { action, reason, date } on a purchase order. The reception statuses are NEVER set here: only a reception gives them.
//   valider    draft → commandée. A firm order recorded in the CRM; nothing is sent to the supplier.
//   brouillon  back to draft, with a reason, when nothing depends on the order
//   annuler    cancelled, with a reason, when nothing depends on the order
//   expedition optional: the supplier announced the shipment on a date. An event, not a step: receiving never needs it.
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params
    const access = await requireUser()
    const body = await req.json() as { action?: string; reason?: string; date?: string }
    const { db } = await createCompanyClient()
    const perms = await currentPerms()
    if (!["valider", "brouillon", "annuler", "expedition"].includes(String(body.action))) return refuse("Action inconnue", 400)
    if (!allows(perms, body.action === "annuler" ? "achats.annuler" : "achats.modifier")) return refuse("Vos permissions ne permettent pas cette action", 403)

    const { data: order } = await db.from("purchase_orders").select("status, number, order_date").eq("id", id).maybeSingle()
    if (!order) return refuse("Commande introuvable", 404)
    const reason = String(body.reason ?? "").trim().slice(0, 1000)

    if (body.action === "expedition") {
      if (!OPEN_STATUSES.includes(order.status)) return refuse("L'expédition se signale sur une commande validée non soldée")
      if (!body.date || !/^\d{4}-\d{2}-\d{2}$/.test(body.date)) return refuse("Indiquez la date d'expédition", 400)
      const failed = await logEvent(db, id, "shipment", { date: body.date, text: reason || null }, access.userId)
      return failed ? refuse(failed, 400) : NextResponse.json({ ok: true })
    }

    let to: string
    if (body.action === "valider") {
      if (!["draft", "sent"].includes(order.status)) return refuse("Seul un brouillon peut être validé")
      const { data: lines } = await db.from("purchase_order_lines").select("quantity, description, product_id").eq("order_id", id)
      if (!lines?.length) return refuse("Ajoutez au moins un produit avant de valider")
      const free = lines.filter(l => !l.product_id)
      if (free.length) return refuse(`Ligne « ${free[0].description} » sans fiche du catalogue : choisissez son produit, sinon elle ne pourrait pas être réceptionnée`)
      if (!order.order_date) return refuse("La date de commande est obligatoire")
      to = "ordered"
    } else {
      if (!reason) return refuse("Indiquez le motif", 400)
      if (order.status === "cancelled") return refuse("La commande est déjà annulée")
      if (body.action === "brouillon" && ["draft", "sent"].includes(order.status)) return refuse("La commande est déjà en brouillon")
      const why = await dependencyRefusal(db, id, order.status)
      if (why) return refuse(why)
      to = body.action === "brouillon" ? "draft" : "cancelled"
    }
    const { data: done, error } = await db.from("purchase_orders").update({ status: to }).eq("id", id).eq("status", order.status).select("id")
    if (error) return refuse(error.message)
    if (!done?.length) return refuse("La commande vient de changer : rechargez la page")
    await logEvent(db, id, "status_change", { from: order.status, to, notes: reason || null }, access.userId)
    return NextResponse.json({ ok: true, status: to })
  } catch (err) {
    return errorResponse(err)
  }
}
