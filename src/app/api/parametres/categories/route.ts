import { NextRequest, NextResponse } from "next/server"
import { createSchemaClient } from "@/lib/supabase/admin"
import { getSchemaFromRequest } from "@/lib/company"
import { errorResponse, requirePermission } from "@/lib/access"
import { dbErrorBody } from "@/lib/stock-engine"

// Product categories: Admin and Super admin only ("catalogue.referentiels"). Duplicates and deletions are refused by the database.
const COLS = "id, name, is_active"
async function open(req: NextRequest) {
  const schema = await getSchemaFromRequest(req)
  await requirePermission("catalogue.referentiels", schema)
  return createSchemaClient(schema)
}

export async function POST(req: NextRequest) {
  try {
    const db = await open(req), { name } = await req.json()
    const { data, error } = await db.from("product_categories").insert([{ name: String(name ?? "") }]).select(COLS).single()
    return error ? NextResponse.json(dbErrorBody(error), { status: 409 }) : NextResponse.json(data)
  } catch (err) {
    return errorResponse(err)
  }
}

/** { id, name } renames, { id, is_active } removes from the lists or puts back. Products keep their category. */
export async function PATCH(req: NextRequest) {
  try {
    const db = await open(req), b = await req.json()
    const update = typeof b.name === "string" ? { name: b.name } : typeof b.is_active === "boolean" ? { is_active: b.is_active } : null
    if (!update) return NextResponse.json({ error: "Rien à modifier" }, { status: 400 })
    const { data, error } = await db.from("product_categories").update(update).eq("id", b.id).is("merged_into", null).select(COLS).maybeSingle()
    if (error) return NextResponse.json(dbErrorBody(error), { status: 409 })
    return data ? NextResponse.json(data) : NextResponse.json({ error: "Catégorie introuvable" }, { status: 404 })
  } catch (err) {
    return errorResponse(err)
  }
}
