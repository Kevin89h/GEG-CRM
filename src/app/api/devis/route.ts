import { NextRequest, NextResponse } from "next/server"
import { createCompanyClient } from "@/lib/company"
import { logActivity } from "@/lib/activity-logger"
import { errorResponse } from "@/lib/access"
import { commentLine, createSalesDocument } from "@/lib/sales-docs"

interface DevisLine {
  product_id: string | null
  description: string
  quantity: number
  unit_price: number
  discount: number
  position: number
  tva_exempt: boolean
  unit_id?: string | null
  line_type?: string | null
}

export async function POST(req: NextRequest)  {
  try {
    const body = await req.json()
    const { order: orderData, lines, user_id } = body as {
      order: Record<string, unknown>
      lines: DevisLine[]
      user_id: string
    }

    const { db } = await createCompanyClient()

    // a note is a comment line: text only (R1 refuses any line without a catalogue sheet)
    const r = await createSalesDocument(db, "sales_orders", { ...orderData, user_id },
      lines.map(l => l.line_type === "comment" ? commentLine(l.description, l.position) : l as unknown as Record<string, unknown>))
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: 400 })
    const order = { id: r.id }, number = r.number

    logActivity({ action: "create", resource: "devis", resourceId: order.id, label: `Devis ${number} créé`, details: { number } })
    return NextResponse.json({ id: order.id })

  } catch (err) {
    return errorResponse(err)
  }
}
