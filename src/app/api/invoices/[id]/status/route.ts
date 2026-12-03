import { createCompanyClient } from "@/lib/company"
import { NextResponse } from "next/server"
import { errorResponse } from "@/lib/access"
import { dbErrorBody } from "@/lib/stock-engine"
import { currentPerms } from "@/lib/current-perms"
import { invoiceStatus, invoiceTransitionError } from "@/lib/invoice-lock"

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params
    const { status } = await req.json()

    const allowed = ["draft", "sent", "partial", "paid", "cancelled"]
    if (!allowed.includes(status)) return NextResponse.json({ error: "Statut invalide" }, { status: 400 })

    const { db } = await createCompanyClient()
    const current = await invoiceStatus(db, id)
    if (!current) return NextResponse.json({ error: "Facture introuvable" }, { status: 404 })
    const refused = invoiceTransitionError(await currentPerms(), current, status)
    if (refused) return NextResponse.json({ error: refused }, { status: 403 })

    const { error } = await db.from("invoices").update({ status }).eq("id", id)
    // a business refusal of the database (e.g. M4 purchase check at emission) is a 409 with its precise message
    if (error) return NextResponse.json(dbErrorBody(error), { status: error.hint === "GEG_REFUS" ? 409 : 500 })   // AR-11 : détail des documents semblables
    return NextResponse.json({ success: true })
  } catch (err) {
    return errorResponse(err)
  }
}
