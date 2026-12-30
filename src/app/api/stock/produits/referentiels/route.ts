import { NextRequest, NextResponse } from "next/server"
import { getSchemaFromRequest } from "@/lib/company"
import { createSchemaClient } from "@/lib/supabase/admin"
import { errorResponse, requirePermission } from "@/lib/access"
import { fetchAll, joinOne } from "@/lib/fetch-all"
import { loadLists, loadPackagings } from "@/lib/catalog-identity"

// GET: controlled lists of the creation form (active values only) and the catalogue used to warn about similar articles. No price.
export async function GET(req: NextRequest) {
  try {
    const schema = await getSchemaFromRequest(req)
    await requirePermission("produits.gerer", schema)
    const db = createSchemaClient(schema)
    type P = { id: string; product_code: string | null; name: string; brand: string | null; reference: string | null; packaging: string | null; packaging_other: string | null; product_type: string | null; grade: string | null; is_active: boolean; category: unknown; unit: unknown }
    const [lists, packagings, products] = await Promise.all([loadLists(db), loadPackagings(db),
      fetchAll<P>(() => db.from("products").select("id, product_code, name, brand, reference, packaging, packaging_other, product_type, grade, is_active, category:product_categories(name), unit:units!products_unit_id_fkey(name)").is("merged_into", null).order("name").order("id"))])
    return NextResponse.json({ ...lists, packagings, items: products.map(p => ({
      id: p.id, code: p.product_code, name: p.name, brand: p.brand, reference: p.reference, packaging: (p.packaging === "Autre" ? p.packaging_other : p.packaging) ?? joinOne(p.unit as { name: string } | null)?.name ?? null,
      type: p.product_type ?? "storable", category: joinOne(p.category as { name: string } | null)?.name ?? null, grade: p.grade, active: p.is_active })) })
  } catch (err) {
    return errorResponse(err)
  }
}
