import { NextRequest, NextResponse } from "next/server"
import { getSchemaFromRequest } from "@/lib/company"
import { createSchemaClient } from "@/lib/supabase/admin"
import { PRODUCT_TYPES, duplicateMessage, findDuplicate, PHYSICAL_TYPES, type SheetIdentity } from "@/lib/catalog-identity"
import { dbErrorBody } from "@/lib/stock-engine"
import { errorResponse, hasPermission, requirePermission, requireSchemaAccess } from "@/lib/access"
import { SENSITIVE, sensitiveFilter } from "@/lib/sensitive"

// GET: active products for pickers (e.g. new purchase order). Purchase price blanked without "produits.prix_achat".
export async function GET(req: NextRequest) {
  try {
    await requirePermission("produits.voir")
    const db = createSchemaClient(await getSchemaFromRequest(req))
    const { data, error } = await db.from("products").select("id, name, reference, buy_price").eq("is_active", true).order("name")
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    return NextResponse.json({ products: (await sensitiveFilter(SENSITIVE.productInternal)).apply(data ?? []) })
  } catch (err) {
    return errorResponse(err)
  }
}

/** Price typed on a sheet: empty, or a number that is not negative */
const priceOf = (v: unknown): number | null | undefined => { if (v === null || v === undefined || v === "") return null; const n = Number(v); return Number.isFinite(n) && n >= 0 ? n : undefined }

export async function POST(req: NextRequest)  {
  try {
    await requirePermission("produits.gerer")
    const body = await req.json()
    const schema = await getSchemaFromRequest(req)
    const db = createSchemaClient(schema)
    await requireSchemaAccess(schema)
    const seeBuy = await hasPermission("produits.prix_achat", schema)

    // Type of sheet: explicit choice (services and discounts never hold stock; only a discount may be negative — M6)
    const product_type: string = body.product_type ?? "storable"
    if (!(PRODUCT_TYPES as readonly string[]).includes(product_type)) return NextResponse.json({ error: "Type d'article invalide (marchandise, consommable, service ou remise)" }, { status: 400 })
    const goods = PHYSICAL_TYPES.includes(product_type)
    // One sheet = one packaging of the referential, mandatory for goods; the database checks it again and writes its label
    const identity: SheetIdentity = { name: String(body.name ?? "").trim(), product_type, brand: typeof body.brand === "string" ? body.brand.trim() || null : null, unit_id: goods ? body.unit_id || null : null }
    if (!identity.name) return NextResponse.json({ error: "Nom du produit obligatoire" }, { status: 400 })
    if (goods && !identity.unit_id) return NextResponse.json({ error: "Conditionnement obligatoire pour une marchandise : choisissez-le dans la liste" }, { status: 400 })
    if (!body.category_id) return NextResponse.json({ error: "Catégorie obligatoire : choisissez-la dans la liste" }, { status: 400 })
    if (!seeBuy && (body.buy_price ?? null) !== null) return NextResponse.json({ error: "Vos permissions ne permettent pas de saisir un prix d'achat" }, { status: 403 })
    const sell_price = priceOf(body.sell_price), buy_price = priceOf(body.buy_price)
    if (sell_price === undefined || buy_price === undefined) return NextResponse.json({ error: "Un prix ne peut pas être négatif" }, { status: 400 })
    // A6: anti-duplicate checked by the SERVER (designation, brand, packaging, type), services and discounts included
    const dup = await findDuplicate(db, identity)
    if (dup) return NextResponse.json({ error: duplicateMessage(dup), duplicate: dup }, { status: 409 })

    const currencyOf = (c: unknown) => ["GNF", "USD", "EUR"].includes(String(c)) ? String(c) : "GNF"
    // The PRD code is given by the database (never reused, never typed). Brand, category, sub-category and grade are checked there too.
    const { data, error } = await db.from("products").insert([{
      ...identity, reference: typeof body.reference === "string" ? body.reference.trim() || null : null, description: body.description || null,
      category_id: body.category_id, subcategory_id: body.subcategory_id || null, grade: body.grade || null, grade_na: body.grade_na === true,
      buy_price, buy_price_currency: currencyOf(body.buy_price_currency), sell_price, currency: currencyOf(body.currency),
      // no VAT rate on a new sheet: the column default (18) is no rule. The rate comes from the document and the tax settings of the company.
      tva_vente: null, tva_achat: null,
    }]).select("*, category:product_categories(id, name), unit:units!products_unit_id_fkey(id, name)").single()
    if (error) {
      if (error.message.includes("products_reference_key")) return NextResponse.json({ error: "Cette référence commerciale est déjà utilisée par une autre fiche." }, { status: 409 })
      return NextResponse.json(dbErrorBody(error), { status: error.hint === "GEG_REFUS" ? 409 : 400 })
    }
    return NextResponse.json(seeBuy ? data : { ...data, buy_price: null, sku: null, internal_notes: null })
  } catch (err) {
    return errorResponse(err)
  }
}
