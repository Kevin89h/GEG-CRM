import { NextRequest, NextResponse } from "next/server"
import { nextInvoiceNumber } from "@/lib/numbering"
import { createCompanyClient } from "@/lib/company"

interface OrderLine {
  description: string
  quantity: number
  unit_price: number
  discount: number
  product_id?: string | null
  line_type?: string | null
  print_on_pdf?: boolean | null
  print_on_delivery?: boolean | null
  tva_exempt?: boolean | null
  order_line_id?: string | null
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const body = await req.json()
  const { account_id, currency, tva, lines, user_id, payment_terms } = body as {
    account_id: string | null
    currency: string
    tva: boolean
    lines: OrderLine[]
    user_id: string
    payment_terms?: string | null
  }

  const { db, schema } = await createCompanyClient()

  const now = new Date()
  const year = now.getFullYear()
  const month = String(now.getMonth() + 1).padStart(2, "0")
  const number = await nextInvoiceNumber(db, now)
  void year; void month

  const today = now.toISOString().split("T")[0]

  function dueDateFromTerms(terms: string | null | undefined): string {
    const days =
      !terms || terms === "immediate" || terms === "immédiat" || terms === "Immédiat" ? 0
      : terms === "30j" ? 30
      : terms === "60j" ? 60
      : terms === "90j" ? 90
      : 30
    const d = new Date(now)
    d.setDate(d.getDate() + days)
    return d.toISOString().split("T")[0]
  }

  const due = dueDateFromTerms(payment_terms)

  const { data: invoice, error: invErr } = await db.from("invoices").insert([{
    number,
    order_id: id,
    account_id,
    currency,
    status: "draft",
    issue_date: today,
    due_date: due,
    user_id,
  }]).select("id").single()

  if (invErr || !invoice) {
    return NextResponse.json({ error: invErr?.message ?? "Erreur création facture" }, { status: 400 })
  }

  if (lines.length > 0) {
    // AR-1 : chaque ligne de facture est rattachée à sa ligne de devis (même fiche produit), pour que la facture
    // reprenne la réservation du devis sans la compter deux fois. Un identifiant étranger au devis est ignoré.
    const { data: quoteLines } = await db.from("sales_order_lines").select("id, product_id").eq("order_id", id)
    const quoteLine = new Map((quoteLines ?? []).map(q => [q.id as string, q.product_id as string | null]))
    const lineRows = lines.map((l, i) => ({
      invoice_id: invoice.id,
      order_line_id: l.line_type !== "comment" && l.order_line_id && quoteLine.has(l.order_line_id)
        && quoteLine.get(l.order_line_id) === (l.product_id ?? null) ? l.order_line_id : null,
      product_id: l.product_id ?? null,
      description: l.description,
      quantity: l.quantity,
      unit_price: l.unit_price,
      discount: l.discount,
      position: i,
      // comment lines are copied as comments (text only, no VAT nor amount)
      tva_rate: l.line_type === "comment" ? 0 : tva && !l.tva_exempt ? 18 : 0,
      line_type: l.line_type === "comment" ? "comment" : "product",
      print_on_pdf: l.print_on_pdf !== false,
      print_on_delivery: l.line_type === "comment" && l.print_on_delivery === true,
    }))
    const { error: lineErr } = await db.from("invoice_lines").insert(lineRows)
    if (lineErr) return NextResponse.json({ error: lineErr.message }, { status: 400 })
  }

  const { error: orderErr } = await db.from("sales_orders").update({ status: "invoiced" }).eq("id", id)
  if (orderErr) return NextResponse.json({ error: orderErr.message }, { status: 400 })

  return NextResponse.json({ invoiceId: invoice.id })
}
