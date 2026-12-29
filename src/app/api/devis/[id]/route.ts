import { NextRequest, NextResponse } from "next/server"
import { createCompanyClient } from "@/lib/company"
import { logActivity } from "@/lib/activity-logger"
import { currentPerms } from "@/lib/current-perms"
import { allows } from "@/lib/permissions"
import { dbErrorBody } from "@/lib/stock-engine"

// PATCH: update order fields (status, payment_terms, valid_until, client_order_ref, tva, etc.)
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const body = await req.json()
  const { db, schema } = await createCompanyClient()

  // The order date can only change while the quote is neither invoiced nor cancelled
  if ("date_order" in body) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(body.date_order))) {
      return NextResponse.json({ error: "Date de commande invalide" }, { status: 400 })
    }
    const { data: current } = await db.from("sales_orders").select("status").eq("id", id).single()
    if (!current) return NextResponse.json({ error: "Devis introuvable" }, { status: 404 })
    if (current.status === "invoiced" || current.status === "cancelled") {
      return NextResponse.json({ error: "La date de commande d'un devis facturé ou annulé ne peut plus être modifiée" }, { status: 400 })
    }
  }

  // REG-09: the printed conditions change only while the quote is neither invoiced nor cancelled
  if ("terms_conditions" in body || "conditions_generales" in body) {
    const { data: cur } = await db.from("sales_orders").select("status").eq("id", id).single()
    if (!cur) return NextResponse.json({ error: "Devis introuvable" }, { status: 404 })
    if (cur.status === "invoiced" || cur.status === "cancelled") {
      return NextResponse.json({ error: "Les conditions d'un devis facturé ou annulé ne peuvent plus être modifiées" }, { status: 409 })
    }
  }

  // E1: an invoiced quote is frozen; only its project stays editable (audited by the database)
  {
    const { data: cur } = await db.from("sales_orders").select("status").eq("id", id).single()
    // F3: a cancelled quote is entirely frozen (no exception)
    if (cur?.status === "cancelled") {
      return NextResponse.json({ error: "Devis annulé : il n'est plus modifiable" }, { status: 409 })
    }
    // AR-1 / CH-07: a quote whose invoices are all cancelled may be cancelled (its reservation is released), nothing else.
    // An active invoice is refused just below, and by the database.
    const cancelsOnly = body.status === "cancelled" && Object.keys(body).length === 1
    if (cur?.status === "invoiced" && !cancelsOnly && Object.keys(body).some(k => k !== "project_code")) {
      return NextResponse.json({ error: "Devis facturé : seul le projet reste modifiable" }, { status: 409 })
    }
  }

  // Status changes need their own permission; an invoiced quote keeps its status (D2, Q2)
  if ("status" in body) {
    const perms = await currentPerms()
    const need = body.status === "cancelled" ? "devis.annuler" : body.status === "confirmed" ? "devis.confirmer" : "devis.modifier"
    if (!allows(perms, need)) return NextResponse.json({ error: "Vos permissions ne permettent pas cette action" }, { status: 403 })
    if (body.status === "invoiced") return NextResponse.json({ error: "Le statut Facturé est donné par la création de la facture" }, { status: 400 })
    const { data: current } = await db.from("sales_orders").select("status").eq("id", id).single()
    if (!current) return NextResponse.json({ error: "Devis introuvable" }, { status: 404 })
    const { count } = await db.from("invoices").select("id", { count: "exact", head: true }).eq("order_id", id).neq("status", "cancelled")
    if (count) return NextResponse.json({ error: "Ce devis a une facture : son statut ne peut plus changer" }, { status: 400 })
  } else if (!allows(await currentPerms(), "devis.modifier")) {
    return NextResponse.json({ error: "Vos permissions ne permettent pas de modifier ce devis" }, { status: 403 })
  }

  const { data, error } = await db
    .from("sales_orders")
    .update(body)
    .eq("id", id)
    .select("id, status, number, payment_terms, valid_until, client_order_ref, tva")
    .single()

  // refus de la base (AR-11 doublon possible, AR-1 réservation impossible…) : message et détail transmis à l'écran
  if (error) return NextResponse.json(dbErrorBody(error), { status: error.hint === "GEG_REFUS" ? 409 : 400 })

  const label = body.status
    ? `Statut devis ${data.number} → ${body.status}`
    : `Devis ${data.number} modifié`
  logActivity({ action: "update", resource: "devis", resourceId: id, label, details: body })

  return NextResponse.json(data)
}
