import { NextRequest, NextResponse } from "next/server"
import { createCompanyClient, getCompanySchema } from "@/lib/company"
import { createClient } from "@/lib/supabase/server"
import { renderBonLivraisonPdf } from "./renderBonLivraisonPdf"
import { mergeDeliveryParts } from "@/lib/delivery-rules"

export const maxDuration = 60
export const runtime = "nodejs"

export async function GET(
  _req: NextRequest, { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params

  const { db } = await createCompanyClient()
  const publicSupa = await createClient()
  const schema = await getCompanySchema()

  const { data: company } = await publicSupa
    .from("companies")
    .select("id, name")
    .eq("schema_name", schema)
    .single()

  const { data: docSettings } = company
    ? await publicSupa.from("document_settings").select("*").eq("company_id", (company as Record<string, unknown>).id as string).maybeSingle()
    : { data: null }

  const { data: dn } = await db
    .from("delivery_notes")
    .select("id, number, status, delivery_date, notes, created_at, account_id, invoice_id, order_id")
    .eq("id", id)
    .single()

  if (!dn) return NextResponse.json({ error: "Not found" }, { status: 404 })

  const { data: lines } = await db
    .from("delivery_note_lines")
    .select("id, description, quantity, warehouse_id, position, line_type, print_on_delivery, invoice_line_id, order_line_id")
    .eq("delivery_note_id", id)
    .order("position")

  // Resolve account name the same way as page.tsx
  let accountName: string | null = null
  const dnr = dn as Record<string, unknown>
  if (dnr.account_id) {
    const { data: acc } = await db.from("accounts").select("name").eq("id", dnr.account_id as string).single()
    accountName = (acc as Record<string, string> | null)?.name ?? null
  } else if (dnr.invoice_id || dnr.order_id) {
    const { data: src } = dnr.invoice_id
      ? await db.from("invoices").select("account:accounts(name)").eq("id", dnr.invoice_id as string).maybeSingle()
      : await db.from("sales_orders").select("account:accounts(name)").eq("id", dnr.order_id as string).maybeSingle()
    const acc = (src as { account?: unknown } | null)?.account
    accountName = ((Array.isArray(acc) ? acc[0] : acc) as { name?: string } | null)?.name ?? null
  }

  // The warehouse is internal information: it is never loaded nor printed on the customer PDF (A2, GEG 23/11/2026)
  // and the parts of a line taken from several warehouses are printed as one line
  const rawLines = mergeDeliveryParts((lines ?? []) as Parameters<typeof mergeDeliveryParts>[0]) as unknown as Record<string, unknown>[]

  // Comment lines are printed only when chosen for the delivery note (print_on_delivery)
  const pdfLines = rawLines
    .filter(l => l.line_type !== "comment" || l.print_on_delivery === true)
    .map(l => l.line_type === "comment" ? {
      description: String(l.description ?? ""),
      quantity: 0,
      warehouse: null,
      is_comment: true,
    } : {
      description: String(l.description ?? ""),
      quantity: Number(l.quantity) || 0,
      warehouse: null,
    })

  const filename = `BL ${dn.number}.pdf`

  const pdfBytes = await renderBonLivraisonPdf({
    number: dn.number as string,
    status: dn.status as string,
    accountName,
    createdAt: dn.created_at as string | null,
    deliveryDate: dn.delivery_date as string | null,
    notes: dn.notes as string | null,
    lines: pdfLines,
    companyName: (company as Record<string, string | null> | null)?.name ?? null,
    docSettings: docSettings as Record<string, unknown> | null,
  })

  return new NextResponse(pdfBytes as unknown as BodyInit, {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${filename}"`,
    },
  })
}
