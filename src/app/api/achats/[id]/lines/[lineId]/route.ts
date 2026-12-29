import { NextRequest, NextResponse } from "next/server"
import { createCompanyClient } from "@/lib/company"
import { errorResponse } from "@/lib/access"
import { draftOnly, seesPurchasePrices } from "@/lib/purchase-server"

type Params = { params: Promise<{ id: string; lineId: string }> }

// PATCH / DELETE a line of a DRAFT only ("achats.modifier"). Only the fields sent are changed: the catalogue sheet of the
// line is never detached by a correction of its quantity or price.
export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    const { id, lineId } = await params
    const body = await req.json()
    const { db } = await createCompanyClient()
    const locked = await draftOnly(db, id)
    if (locked) return locked
    if (body.quantity !== undefined && !(Number(body.quantity) > 0)) return NextResponse.json({ error: "La quantité doit être supérieure à zéro" }, { status: 400 })
    if (body.fob_unit_price !== undefined && !(Number(body.fob_unit_price) >= 0)) return NextResponse.json({ error: "Prix unitaire invalide" }, { status: 400 })
    const patch: Record<string, unknown> = {}
    for (const k of ["description", "quantity", "fob_unit_price", "product_id"]) if (body[k] !== undefined) patch[k] = body[k]
    const { data, error } = await db.from("purchase_order_lines").update(patch).eq("id", lineId).eq("order_id", id)
      .select("id, product_id, description, quantity, fob_unit_price, position").single()
    if (error) return NextResponse.json({ error: error.message }, { status: 400 })
    return NextResponse.json(await seesPurchasePrices() ? data : { ...data, fob_unit_price: null })
  } catch (err) {
    return errorResponse(err)
  }
}

export async function DELETE(_req: NextRequest, { params }: Params) {
  try {
    const { id, lineId } = await params
    const { db } = await createCompanyClient()
    const locked = await draftOnly(db, id)
    if (locked) return locked
    const { error } = await db.from("purchase_order_lines").delete().eq("id", lineId).eq("order_id", id)
    if (error) return NextResponse.json({ error: error.message }, { status: 400 })
    return NextResponse.json({ ok: true })
  } catch (err) {
    return errorResponse(err)
  }
}
