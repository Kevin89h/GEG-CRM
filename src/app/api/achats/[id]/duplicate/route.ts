import { NextRequest, NextResponse } from "next/server"
import { createCompanyClient } from "@/lib/company"
import { errorResponse, requireUser } from "@/lib/access"
import { PRICE_GAP } from "@/lib/purchase"
import { loadTerms, logEvent, writeCostsAndTerms } from "@/lib/purchase-server"

// POST — new DRAFT with the same content ("achats.creer"). Never copied: number, receptions, supplier invoices, payments,
// signed documents, notes, history, supplier reference, justification of a tax exemption and dates (the order date is today's).
export async function POST(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params
    const access = await requireUser()
    const { db } = await createCompanyClient()
    const [{ data: src }, { data: lines }, { data: costs }, terms] = await Promise.all([
      db.from("purchase_orders").select("number, supplier_id, supplier_name, currency, incoterm, notes, terms_conditions, global_discount_pct, project_code, tax_regime, tax_param_id, tax_rate, tax_in_cost").eq("id", id).maybeSingle(),
      db.from("purchase_order_lines").select("product_id, description, quantity, fob_unit_price, position").eq("order_id", id).order("position"),
      db.from("purchase_costs").select("id, type, label, amount, currency").eq("order_id", id),
      loadTerms(db, id),
    ])
    if (!src) return NextResponse.json({ error: "Commande introuvable" }, { status: 404 })
    const { count } = await db.from("purchase_orders").select("id", { count: "exact", head: true })
    const number = `PO-${new Date().getFullYear()}-${String((count ?? 0) + 1).padStart(4, "0")}-${Date.now().toString().slice(-4)}`
    const { number: from, ...header } = src
    const { data: order, error } = await db.from("purchase_orders")
      .insert([{ ...header, number, status: "draft", order_date: new Date().toISOString().slice(0, 10), user_id: access.userId }]).select("id").single()
    if (error || !order) return NextResponse.json({ error: error?.message ?? "Duplication impossible" }, { status: 400 })
    if (lines?.length) {
      const { error: le } = await db.from("purchase_order_lines").insert(lines.map(l => ({ ...l, order_id: order.id })))
      if (le) return NextResponse.json({ error: le.message }, { status: 400 })
    }
    const failed = await writeCostsAndTerms(db, order.id,
      (costs ?? []).filter(c => c.type !== PRICE_GAP).map(c => ({ row: { type: c.type, label: c.label, amount: Number(c.amount), currency: c.currency }, supplier: terms.supplier_cost_ids.includes(c.id) })),
      { ...terms, supplier_reference: null, payment_due: null, tax_justification: null }, access.userId)
    if (failed) return NextResponse.json({ error: failed }, { status: 400 })
    await logEvent(db, order.id, "duplicated", { from_id: id, from }, access.userId)
    return NextResponse.json({ id: order.id, number })
  } catch (err) {
    return errorResponse(err)
  }
}
