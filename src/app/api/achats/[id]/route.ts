import { NextRequest, NextResponse } from "next/server"
import { createCompanyClient } from "@/lib/company"
import { errorResponse, requireUser } from "@/lib/access"
import { cleanOrder, draftOnly, taxColumns, writeCostsAndTerms, type OrderBody } from "@/lib/purchase-server"

// PATCH { order, lines, costs, terms } — edits a DRAFT ("achats.modifier", middleware). Refused once the order is
// validated: its content is contractual. The new lines and fees are written before the former ones are removed.
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params
    const access = await requireUser()
    const { db } = await createCompanyClient()
    const locked = await draftOnly(db, id)
    if (locked) return locked
    const clean = cleanOrder(await req.json() as OrderBody)
    if ("error" in clean) return NextResponse.json({ error: clean.error }, { status: 400 })

    const tax = await taxColumns(db, clean.terms)
    if ("error" in tax) return NextResponse.json({ error: tax.error }, { status: 400 })

    const [{ data: oldLines }, { data: oldCosts }] = await Promise.all([
      db.from("purchase_order_lines").select("id").eq("order_id", id), db.from("purchase_costs").select("id").eq("order_id", id),
    ])
    // the status is part of the condition: an order validated in the meantime by someone else is not touched
    const { data: updated, error } = await db.from("purchase_orders").update({ ...clean.header, ...tax.columns, updated_at: new Date().toISOString() }).eq("id", id).in("status", ["draft", "sent"]).select("id")
    if (error) return NextResponse.json({ error: error.message }, { status: 400 })
    if (!updated?.length) return NextResponse.json({ error: "La commande vient d'être validée : elle n'est plus modifiable" }, { status: 409 })
    const { error: lineErr } = await db.from("purchase_order_lines").insert(clean.lines.map(l => ({ ...l, order_id: id })))
    if (lineErr) return NextResponse.json({ error: lineErr.message }, { status: 400 })
    if (oldLines?.length) await db.from("purchase_order_lines").delete().eq("order_id", id).in("id", oldLines.map(l => l.id))
    const failed = await writeCostsAndTerms(db, id, clean.costs, tax.terms, access.userId)
    if (failed) return NextResponse.json({ error: failed }, { status: 400 })
    if (oldCosts?.length) await db.from("purchase_costs").delete().eq("order_id", id).in("id", oldCosts.map(c => c.id))
    return NextResponse.json({ id })
  } catch (err) {
    return errorResponse(err)
  }
}
