import { NextRequest, NextResponse } from "next/server"
import { createSchemaClient } from "@/lib/supabase/admin"
import { getSchemaFromRequest } from "@/lib/company"
import { errorResponse, requirePermission } from "@/lib/access"
import { dbErrorBody } from "@/lib/stock-engine"
import { LISTS, type ListName } from "@/lib/catalog-refs"
import { VALUE_COLS } from "@/lib/catalog-identity"

// Simple lists of the catalogue (brands, grades, containers, capacities, measures): Admin and Super admin only ("catalogue.referentiels").
// The database gives every value its single spelling, refuses duplicates (capitals, spaces, accents, 1 L = 1000 mL) and deletions.
const number = (v: unknown) => { const t = String(v ?? "").trim().replace(",", "."); return !t ? null : /^-?\d+(\.\d+)?$/.test(t) ? Number(t) : undefined }

export async function POST(req: NextRequest) {
  try {
    const schema = await getSchemaFromRequest(req)
    const access = await requirePermission("catalogue.referentiels", schema)
    const b = await req.json(), list = b.list as ListName, capacity = number(b.capacity), factor = number(b.factor)
    if (!(list in LISTS)) return NextResponse.json({ error: "Liste inconnue" }, { status: 400 })
    if (capacity === undefined || factor === undefined) return NextResponse.json({ error: "Indiquez un nombre positif." }, { status: 400 })
    const row = list === "contenance" ? { name: "", capacity, measure: b.measure || null } : list === "mesure" ? { name: String(b.name ?? ""), label: String(b.label ?? "").trim() || null, family: b.family || null, factor } : { name: String(b.name ?? "") }
    const { data, error } = await createSchemaClient(schema).from("catalog_values").insert([{ list, ...row, created_by: access.userId }]).select(VALUE_COLS).single()
    return error ? NextResponse.json(dbErrorBody(error), { status: 409 }) : NextResponse.json(data)
  } catch (err) {
    return errorResponse(err)
  }
}

/** { id, is_active } removes from the list or puts back; { id, name } corrects the spelling of a brand (and of the sheets that carry it) */
export async function PATCH(req: NextRequest) {
  try {
    const schema = await getSchemaFromRequest(req)
    await requirePermission("catalogue.referentiels", schema)
    const b = await req.json()
    const update = typeof b.name === "string" ? { name: b.name } : typeof b.is_active === "boolean" ? { is_active: b.is_active } : null
    if (!update) return NextResponse.json({ error: "Rien à modifier" }, { status: 400 })
    const { data, error } = await createSchemaClient(schema).from("catalog_values").update(update).eq("id", b.id).select(VALUE_COLS).maybeSingle()
    if (error) return NextResponse.json(dbErrorBody(error), { status: 409 })
    return data ? NextResponse.json(data) : NextResponse.json({ error: "Valeur introuvable" }, { status: 404 })
  } catch (err) {
    return errorResponse(err)
  }
}
