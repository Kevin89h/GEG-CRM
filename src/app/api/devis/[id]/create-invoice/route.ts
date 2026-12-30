import { NextRequest, NextResponse } from "next/server"
import { createCompanyClient } from "@/lib/company"
import { createSalesDocument, dueDate, isCommentLine } from "@/lib/sales-docs"

// POST — draft invoice of a CONFIRMED quote. The quote is read from the database (lines, client, currency, VAT, terms):
// the invoice is exactly the quote as recorded. The quote moves to "invoiced" in one conditional update: on a double click or
// with two users at once, only one invoice remains, the other request removes the draft it has just created.
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const { user_id } = await req.json().catch(() => ({})) as { user_id?: string }
  const { db } = await createCompanyClient()

  const { data: order } = await db.from("sales_orders").select("id, number, status, account_id, currency, tva, payment_terms").eq("id", id).maybeSingle()
  if (!order) return NextResponse.json({ error: "Devis introuvable" }, { status: 404 })
  const refused = async () => {
    const { data: inv } = await db.from("invoices").select("id, number").eq("order_id", id).neq("status", "cancelled").order("created_at").limit(1).maybeSingle()
    return NextResponse.json({
      error: inv ? `Ce devis est déjà facturé (${inv.number}). Aucune seconde facture n'a été créée.` : "Seul un devis confirmé peut être facturé.",
    }, { status: 409 })
  }
  if (order.status !== "confirmed") return refused()

  const { data: src, error: srcErr } = await db.from("sales_order_lines").select("*").eq("order_id", id).order("position")
  type Src = { id: string; product_id: string | null; description: string; quantity: number; unit_price: number; discount: number; tva_exempt: boolean | null; line_type: string | null; print_on_pdf: boolean | null; print_on_delivery: boolean | null }
  const now = new Date()
  if (srcErr) return NextResponse.json({ error: srcErr.message }, { status: 400 })
  const r = await createSalesDocument(db, "invoices", {
    order_id: id,
    account_id: order.account_id,
    currency: order.currency,
    status: "draft",
    issue_date: now.toISOString().split("T")[0],
    due_date: dueDate(order.payment_terms, now),
    user_id,
  }, ((src ?? []) as Src[]).map((l, i) => ({
    // AR-1 : chaque ligne de facture est rattachée à sa ligne de devis, pour que la facture reprenne la réservation
    // du devis sans la compter deux fois
    order_line_id: isCommentLine(l) ? null : l.id,
    product_id: l.product_id,
    description: l.description,
    quantity: l.quantity,
    unit_price: l.unit_price,
    discount: l.discount ?? 0,
    position: i,
    tva_rate: order.tva && !l.tva_exempt && !isCommentLine(l) ? 18 : 0,
    line_type: l.line_type ?? "product",
    print_on_pdf: l.print_on_pdf ?? true,
    print_on_delivery: l.print_on_delivery ?? false,
  })), now)
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: 400 })
  const { data: taken, error: takeErr } = await db.from("sales_orders").update({ status: "invoiced" }).eq("id", id).eq("status", "confirmed").select("id")
  if (takeErr || !taken?.length) {
    await db.from("invoices").delete().eq("id", r.id).eq("status", "draft")
    return takeErr ? NextResponse.json({ error: takeErr.message }, { status: 409 }) : refused()
  }
  return NextResponse.json({ invoiceId: r.id })
}
