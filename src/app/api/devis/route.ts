import { invalidSalesLines, lineKind } from "@/lib/catalog"
import { NextRequest, NextResponse } from "next/server"
import { createCompanyClient } from "@/lib/company"
import { logActivity } from "@/lib/activity-logger"
import { errorResponse, requireUser } from "@/lib/access"
import { createSalesDocument } from "@/lib/sales-docs"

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
    const { order: orderData, lines } = body as {
      order: Record<string, unknown>
      lines: DevisLine[]
    }
    // OBS-003: the author is the signed-in user, read on the server; any user_id sent by the browser is ignored
    const { userId: user_id } = await requireUser()

    const { db, schema } = await createCompanyClient()
    // R1 / R2: every line is an active product or service of the catalogue
    const invalid = await invalidSalesLines(db, lines ?? [])
    if (invalid) return NextResponse.json({ error: invalid }, { status: 400 })

    // status / number / author can never come from the browser: a new quote is always a draft
    const { status: _s, number: _n, user_id: _u, id: _i, ...safeOrder } = (orderData ?? {}) as Record<string, unknown>
    void _s; void _n; void _u; void _i
    const r = await createSalesDocument(db, "sales_orders", { ...safeOrder, user_id, status: "draft" }, (lines ?? []).map(l => ({ ...l, ...lineKind(l) })))
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: 400 })
    const order = { id: r.id }, number = r.number

    logActivity({ action: "create", resource: "devis", resourceId: order.id, label: `Devis ${number} créé`, details: { number } })
    return NextResponse.json({ id: order.id })

  } catch (err) {
    return errorResponse(err)
  }
}
