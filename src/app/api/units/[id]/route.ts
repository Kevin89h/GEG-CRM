import { NextRequest, NextResponse } from "next/server"
import { createSchemaClient } from "@/lib/supabase/admin"
import { getSchemaFromRequest } from "@/lib/company"
import { errorResponse, requirePermission } from "@/lib/access"
import { dbErrorBody } from "@/lib/stock-engine"
import { PACKAGING_COLS } from "@/lib/catalog-identity"

// A packaging is never renamed nor deleted (sheets and documents quote it): it leaves the list, or comes back.
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params
    const schema = await getSchemaFromRequest(req)
    await requirePermission("catalogue.referentiels", schema)
    const { is_active } = await req.json()
    if (typeof is_active !== "boolean") return NextResponse.json({ error: "Rien à modifier" }, { status: 400 })
    const { data, error } = await createSchemaClient(schema).from("units").update({ is_active }).eq("id", id).not("kind", "is", null)
      .select(PACKAGING_COLS).maybeSingle()
    if (error) return NextResponse.json(dbErrorBody(error), { status: 409 })
    return data ? NextResponse.json(data) : NextResponse.json({ error: "Conditionnement introuvable" }, { status: 404 })
  } catch (err) {
    return errorResponse(err)
  }
}
