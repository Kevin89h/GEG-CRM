import { createCompanyClient } from "@/lib/company"
import { NextResponse } from "next/server"
import { createSalesDocument } from "@/lib/sales-docs"

export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const { db } = await createCompanyClient()

  // Fetch original invoice + lines
  const { data: original, error: fetchErr } = await db
    .from("invoices")
    .select("account_id, currency, notes, internal_notes, lines:invoice_lines(description, product_id, quantity, unit_price, discount, tva_rate, position, line_type, print_on_pdf, print_on_delivery)")
    .eq("id", id)
    .single()

  if (fetchErr || !original) return NextResponse.json({ error: fetchErr?.message ?? "Introuvable" }, { status: 404 })

  // Create new draft invoice with its lines (comment lines stay comments)
  const now = new Date()
  const r = await createSalesDocument(db, "invoices", {
    account_id: original.account_id,
    currency: original.currency,
    notes: original.notes,
    internal_notes: original.internal_notes, // G3: internal comments kept too (never printed)
    status: "draft",
    issue_date: now.toISOString().split("T")[0],
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  }, ((original.lines ?? []) as any[]).map((l, i) => ({ ...l, position: l.position ?? i })), now)
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: 400 })
  return NextResponse.json({ id: r.id })
}
