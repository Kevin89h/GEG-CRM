import { NextRequest, NextResponse } from "next/server"
import { createCompanyClient } from "@/lib/company"
import { errorResponse } from "@/lib/access"
import { draftOnly, seesPurchasePrices } from "@/lib/purchase-server"

// POST — adds a line to a DRAFT only ("achats.modifier"): a validated order is contractual.
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params
    const body = await req.json()
    const { db } = await createCompanyClient()
    const locked = await draftOnly(db, id)
    if (locked) return locked
    if (!String(body.description ?? "").trim() || !(Number(body.quantity) > 0) || !(Number(body.fob_unit_price) >= 0)) {
      return NextResponse.json({ error: "Désignation, quantité supérieure à zéro et prix unitaire obligatoires" }, { status: 400 })
    }
    const { data, error } = await db.from("purchase_order_lines")
      .insert([{ order_id: id, product_id: body.product_id ?? null, description: body.description, quantity: Number(body.quantity), fob_unit_price: Number(body.fob_unit_price), position: body.position ?? 0 }])
      .select("id, product_id, description, quantity, fob_unit_price, position").single()
    if (error) return NextResponse.json({ error: error.message }, { status: 400 })
    return NextResponse.json(await seesPurchasePrices() ? data : { ...data, fob_unit_price: null })
  } catch (err) {
    return errorResponse(err)
  }
}
