import { NextRequest, NextResponse } from "next/server"
import { createSchemaClient } from "@/lib/supabase/admin"
import { getSchemaFromRequest } from "@/lib/company"
import { errorResponse, requirePermission } from "@/lib/access"
import { dbErrorBody } from "@/lib/stock-engine"
import { PACKAGING_COLS } from "@/lib/catalog-identity"

// Packaging referential: Admin and Super admin only ("catalogue.referentiels"). Structured fields only (container, number of units, capacity, measure), no free text: the database
// checks them, builds the label and refuses duplicates (1 L = 1000 mL).
export async function POST(req: NextRequest) {
  try {
    const schema = await getSchemaFromRequest(req)
    const access = await requirePermission("catalogue.referentiels", schema)
    const b = await req.json(), raw = String(b.capacity ?? "").trim().replace(",", ".")
    if (raw && !/^-?\d+(\.\d+)?$/.test(raw)) return NextResponse.json({ error: "La contenance doit être un nombre positif." }, { status: 400 })
    const count = String(b.unit_count ?? "").trim()
    if (count && !/^\d{1,5}$/.test(count)) return NextResponse.json({ error: "Le nombre d'unités est un nombre entier." }, { status: 400 })
    const { data, error } = await createSchemaClient(schema).from("units")
      .insert([{ name: "", type: "unit", kind: b.kind || "", unit_count: count ? Number(count) : null, capacity: raw || null, measure: b.measure || null, created_by: access.userId }])
      .select(PACKAGING_COLS).single()
    return error ? NextResponse.json(dbErrorBody(error), { status: 409 }) : NextResponse.json(data)
  } catch (err) {
    return errorResponse(err)
  }
}
