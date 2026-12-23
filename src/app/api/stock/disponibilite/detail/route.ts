import { NextRequest, NextResponse } from "next/server"
import { getCompanySchema } from "@/lib/company"
import { createSchemaClient } from "@/lib/supabase/admin"
import { errorResponse, requirePermission } from "@/lib/access"
import { loadAvailability } from "@/lib/stock-availability"

// GET ?product=<id> — how the availability of a product is made up: depots, transfers under way, confirmed purchases
// still to receive, undelivered sales. Quantities only, for every profile that sees the stock (AR-1, AR-16).
export async function GET(req: NextRequest) {
  try {
    const schema = await getCompanySchema()
    await requirePermission(["stock.voir", "produits.voir"], schema)
    const id = new URL(req.url).searchParams.get("product") ?? ""
    if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: "Produit inconnu" }, { status: 400 })
    return NextResponse.json(await loadAvailability(createSchemaClient(schema), id))
  } catch (err) {
    return errorResponse(err)
  }
}
