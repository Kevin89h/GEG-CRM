import { NextRequest, NextResponse } from "next/server"
import { createCompanyClient } from "@/lib/company"
import { errorResponse, requireUser } from "@/lib/access"
import { cleanOrder, historyRefusal, logEvent, taxColumns, writeCostsAndTerms, type OrderBody } from "@/lib/purchase-server"

// POST { order, lines, costs, terms, internal_note } — saves a DRAFT purchase order ("achats.creer", middleware).
// A draft commits to nothing: no stock, no purchase to receive, nothing sent to the supplier. The author is the signed-in
// user (never the browser's word) and every field is checked here.
export async function POST(req: NextRequest) {
  try {
    const access = await requireUser()
    const body = await req.json() as OrderBody & { internal_note?: string }
    const clean = cleanOrder(body)
    if ("error" in clean) return NextResponse.json({ error: clean.error }, { status: 400 })
    const { db } = await createCompanyClient()
    const closed = await historyRefusal(db)
    if (closed) return closed

    const tax = await taxColumns(db, clean.terms)
    if ("error" in tax) return NextResponse.json({ error: tax.error }, { status: 400 })

    const { count } = await db.from("purchase_orders").select("id", { count: "exact", head: true })
    const number = `PO-${new Date().getFullYear()}-${String((count ?? 0) + 1).padStart(4, "0")}-${Date.now().toString().slice(-4)}`
    const { data: order, error } = await db.from("purchase_orders").insert([{ ...clean.header, ...tax.columns, number, user_id: access.userId, status: "draft" }]).select("id").single()
    if (error || !order) return NextResponse.json({ error: error?.message ?? "Création impossible" }, { status: 400 })

    const { error: lineErr } = await db.from("purchase_order_lines").insert(clean.lines.map(l => ({ ...l, order_id: order.id })))
    const failed = lineErr?.message ?? await writeCostsAndTerms(db, order.id, clean.costs, tax.terms, access.userId)
    const note = typeof body.internal_note === "string" ? body.internal_note.trim().slice(0, 4000) : ""
    if (note) await logEvent(db, order.id, "note", { text: note }, access.userId)
    if (failed) return NextResponse.json({ id: order.id, number, warning: `Brouillon ${number} créé mais incomplet : ${failed}` })
    return NextResponse.json({ id: order.id, number })
  } catch (err) {
    return errorResponse(err)
  }
}
