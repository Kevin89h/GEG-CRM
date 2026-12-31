import { NextRequest, NextResponse } from "next/server"
import { createSchemaClient } from "@/lib/supabase/admin"
import { getSchemaFromRequest } from "@/lib/company"
import { errorResponse, requirePermission } from "@/lib/access"
import { dbErrorBody } from "@/lib/stock-engine"
import { CATEGORY_COLS as COLS } from "@/lib/catalog-identity"

// Product categories and sub-categories: Admin and Super admin only ("catalogue.referentiels"). Duplicates and deletions are refused by the database.
async function open(req: NextRequest) {
  const schema = await getSchemaFromRequest(req)
  await requirePermission("catalogue.referentiels", schema)
  return createSchemaClient(schema)
}

export async function POST(req: NextRequest) {
  try {
    const db = await open(req), { name, parent_id } = await req.json()
    const { data, error } = await db.from("product_categories").insert([{ name: String(name ?? ""), parent_id: parent_id || null }]).select(COLS).single()
    return error ? NextResponse.json(dbErrorBody(error), { status: 409 }) : NextResponse.json(data)
  } catch (err) {
    return errorResponse(err)
  }
}

/** { id, name } renames, { id, is_active } removes from the lists or puts back; the other fields are the rules of the product form
 *  (article types, grade list, mandatory grade or sub-category). Products keep their category. */
export async function PATCH(req: NextRequest) {
  try {
    const db = await open(req), b = await req.json()
    const update = Object.fromEntries(["name", "is_active", "product_types", "grade_list", "grade_required", "grade_exempt", "sub_required"].filter(k => k in b).map(k => [k, b[k]]))
    if (!Object.keys(update).length) return NextResponse.json({ error: "Rien à modifier" }, { status: 400 })
    const { data, error } = await db.from("product_categories").update(update).eq("id", b.id).is("merged_into", null).select(COLS).maybeSingle()
    if (error) return NextResponse.json(dbErrorBody(error), { status: 409 })
    return data ? NextResponse.json(data) : NextResponse.json({ error: "Catégorie introuvable" }, { status: 404 })
  } catch (err) {
    return errorResponse(err)
  }
}
