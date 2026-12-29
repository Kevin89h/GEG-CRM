import { NextRequest, NextResponse } from "next/server"
import { createCompanyClient } from "@/lib/company"
import { dbErrorBody } from "@/lib/stock-engine"

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const body = await req.json()

  const { db } = await createCompanyClient()
    { const { data: so } = await db.from("sales_orders").select("status").eq("id", id).single()
      if (so?.status === "invoiced" || so?.status === "cancelled") return NextResponse.json({ error: so.status === "cancelled" ? "Devis annulé : ses lignes ne sont plus modifiables" : "Devis facturé : ses lignes ne sont plus modifiables" }, { status: 409 }) }

  const { data: existing } = await db
    .from("sales_order_lines")
    .select("position")
    .eq("order_id", id)
    .order("position", { ascending: false })
    .limit(1)
    .maybeSingle()

  const nextPosition = ((existing?.position as number) ?? 0) + 1

  // R1: a new line is created already linked to its catalogue sheet (designation and price of the sheet by default)
  let product: Record<string, unknown> | null = null
  if (typeof body.product_id === "string" && body.product_id) {
    const { data: p } = await db.from("products").select("*").eq("id", body.product_id).maybeSingle()
    if (!p) return NextResponse.json({ error: "Fiche introuvable" }, { status: 400 })
    product = p as Record<string, unknown>
  }

  const { data, error } = await db.from("sales_order_lines").insert([{
    order_id: id,
    ...(product ? { product_id: product.id } : {}),
    description: body.description ?? (product?.name as string | undefined) ?? "Nouvelle ligne",
    quantity: body.quantity ?? 1,
    unit_price: body.unit_price ?? (product ? Number(product.sell_price ?? product.sale_price ?? 0) : 0),
    discount: body.discount ?? 0,
    position: nextPosition,
  }]).select("id, description, quantity, unit_price, discount, position, product_id, tva_exempt").single()

  // AR-1: on a confirmed quote the database checks the commercial availability again
  if (error) return NextResponse.json(dbErrorBody(error), { status: error.hint === "GEG_REFUS" ? 409 : 400 })
  return NextResponse.json(data)
}
