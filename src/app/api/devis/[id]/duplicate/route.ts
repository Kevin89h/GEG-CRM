import { NextRequest, NextResponse } from "next/server"
import { createCompanyClient } from "@/lib/company"
import { createSalesDocument } from "@/lib/sales-docs"

export async function POST(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const { db } = await createCompanyClient()

  const { data: source, error: srcErr } = await db
    .from("sales_orders")
    .select("account_id, contact_id, currency, payment_terms, notes, additional_info, tva, user_id, terms_conditions, conditions_generales")
    .eq("id", id)
    .single()

  if (srcErr || !source) return NextResponse.json({ error: "Devis introuvable" }, { status: 404 })

  const { data: sourceLines } = await db
    .from("sales_order_lines")
    .select("product_id, description, quantity, unit_price, discount, position, tva_exempt, line_type, print_on_pdf, print_on_delivery")
    .eq("order_id", id)
    .order("position")

  const r = await createSalesDocument(db, "sales_orders", {
    account_id: source.account_id,
    contact_id: source.contact_id,
    currency: source.currency,
    payment_terms: source.payment_terms,
    notes: source.notes,
    additional_info: source.additional_info, // G3: customer comments are kept too
    // REG-09: the conditions of the quote are copied with it
    terms_conditions: (source as Record<string, unknown>).terms_conditions ?? null,
    conditions_generales: (source as Record<string, unknown>).conditions_generales ?? null,
    tva: source.tva,
    user_id: source.user_id,
    status: "draft",
  }, (sourceLines ?? []) as Record<string, unknown>[])
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: 400 })
  return NextResponse.json({ id: r.id })
}
