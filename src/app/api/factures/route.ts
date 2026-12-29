import { NextRequest, NextResponse } from "next/server"
import { createCompanyClient } from "@/lib/company"
import { logActivity } from "@/lib/activity-logger"
import { errorResponse } from "@/lib/access"
import { currentPerms } from "@/lib/current-perms"
import { invoiceTransitionError } from "@/lib/invoice-lock"
import { commentLine, createSalesDocument } from "@/lib/sales-docs"
import { dbErrorBody } from "@/lib/stock-engine"

interface InvoiceLine {
  product_id: string | null
  description: string
  quantity: number
  unit_price: number
  discount: number
  position: number
  tva_rate: number
  line_type?: string | null
}

export async function POST(req: NextRequest)  {
  try {
    const body = await req.json()
    const { invoice: invoiceData, lines, user_id } = body as {
      invoice: Record<string, unknown>
      lines: InvoiceLine[]
      user_id: string
    }

    const { db } = await createCompanyClient()
    const issueDate = invoiceData.issue_date ? new Date(invoiceData.issue_date as string) : new Date()

    // M4 (GEG 24/11/2026): the invoice is created as a DRAFT with its lines, then emitted: the purchase check of the
    // database runs at the emission (draft → sent) and can never be bypassed by creating it already emitted
    const requestedStatus = (invoiceData.status as string | undefined) ?? "draft"
    const r = await createSalesDocument(db, "invoices", { ...invoiceData, status: "draft", user_id },
      lines.map(l => l.line_type === "comment" ? commentLine(l.description, l.position) : l as unknown as Record<string, unknown>), issueDate)
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: 400 })
    const invoice = { id: r.id }, number = r.number

    if (requestedStatus !== "draft") {
      const refused = invoiceTransitionError(await currentPerms(), "draft", requestedStatus)
      if (refused) return NextResponse.json({ error: refused, id: invoice.id }, { status: 403 })
      const { error: stErr } = await db.from("invoices").update({ status: requestedStatus }).eq("id", invoice.id)
      // refused (e.g. goods not covered by stock nor by a recorded purchase): the invoice stays a draft, with the reason
      if (stErr) return NextResponse.json({ ...dbErrorBody(stErr), id: invoice.id }, { status: 409 })
    }

    logActivity({ action: "create", resource: "invoice", resourceId: invoice.id, label: `Facture ${number} créée`, details: { number } })
    return NextResponse.json({ id: invoice.id })

  } catch (err) {
    return errorResponse(err)
  }
}
