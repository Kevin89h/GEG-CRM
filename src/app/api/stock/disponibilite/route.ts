import { activeSheets } from "@/lib/product-alias"
import { NextRequest, NextResponse } from "next/server"
import { depotLabel } from "@/lib/depots"
import { isStocked, TYPE_LABEL } from "@/lib/product-labels"
import { createCompanyClient } from "@/lib/company"
import { errorResponse, requirePermission } from "@/lib/access"

// Any user of the active company, as the other stock screens (AR-16: quantities for everyone, never a value).
// GET ?ids=a,b[&devis=id|&facture=id] — stock per warehouse and commercial availability (AR-1) of the given products.
// With a document, "autres" is what the OTHER documents reserve: exactly the figure checked when it is confirmed or emitted
// (an invoice also takes over the reservation of its quote).
// Used on quotes, invoices (R3 alerts and A2 availability). Only goods are followed in stock: consumables, services and discounts are flagged and never checked (R5, GEG 31/12/2026).
// Only ACTIVE PHYSICAL warehouses count (the non-physical "Livraison directe" location is not a stock).
// A2 (GEG 24/11/2026): PRD code, brand, packaging and unit of each sheet are returned for display — internal screens only,
// warehouses are never printed on customer documents.
export async function GET(req: NextRequest) {
  try {
    await requirePermission("stock.voir")
    const search = new URL(req.url).searchParams, uuid = (k: string) => { const v = search.get(k); return v && /^[0-9a-f-]{36}$/i.test(v) ? v : null }
    const ids = (search.get("ids") ?? "").split(",").map(s => s.trim()).filter(Boolean).slice(0, 200)
    if (!ids.length) return NextResponse.json({ products: {} })
    const { db } = await createCompanyClient()
    // GEG Singapour has no product code: fall back to the columns common to both companies
    const first = await db.from("products").select("id, name, product_type, product_code, brand, packaging, packaging_other, unit:units(name)").in("id", ids)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const products: any[] | null = first.error ? (await db.from("products").select("id, name, product_type, brand, packaging, packaging_other, unit:units(name)").in("id", ids)).data : first.data
    const active = await activeSheets(db, ids), held = ids.map(active)   // merged sheet: stock and reservations of the kept one
    const quoteId = uuid("devis"), invoiceId = uuid("facture")
    const [{ data: levels }, { data: warehouses }, { data: dispo }, { data: engaged }, { data: inv }] = await Promise.all([
      db.from("stock_levels").select("product_id, warehouse_id, quantity").in("product_id", held),
      db.from("warehouses").select("id, name").eq("is_active", true).eq("kind", "physical").order("name"),
      db.from("stock_disponibilite").select("product_id, physique, en_transit, achats_a_recevoir").in("product_id", held),
      db.from("stock_engagements").select("product_id, source, document_id, quantite").in("product_id", held),
      invoiceId ? db.from("invoices").select("order_id").eq("id", invoiceId).maybeSingle() : Promise.resolve({ data: null }),
    ])
    const own = new Set([quoteId && `devis:${quoteId}`, invoiceId && `facture:${invoiceId}`, inv?.order_id && `devis:${inv.order_id}`])
    const out: Record<string, { name: string; service: boolean; type: string; total: number; autres: number; attendu: number; immediat: number; commercial: number; warehouses: { id: string; name: string; quantity: number }[]; product_code: string | null; brand: string | null; packaging: string | null; unit: string | null }> = {}
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    for (const p of (products ?? []) as any[]) {
      const ws = ((warehouses ?? []) as { id: string; name: string }[]).map(w => ({
        id: w.id, name: depotLabel(w.name),
        quantity: Number((levels ?? []).find(l => l.product_id === active(p.id) && l.warehouse_id === w.id)?.quantity ?? 0),
      }))
      const unit = Array.isArray(p.unit) ? p.unit[0] : p.unit
      const d = (dispo ?? []).find(x => x.product_id === active(p.id))
      const autres = (engaged ?? []).filter(e => e.product_id === active(p.id) && !own.has(`${e.source}:${e.document_id}`)).reduce((s, e) => s + Number(e.quantite), 0)
      const attendu = Number(d?.en_transit ?? 0) + Number(d?.achats_a_recevoir ?? 0)
      out[p.id] = {
        autres, attendu, immediat: Number(d?.physique ?? 0) - autres, commercial: Number(d?.physique ?? 0) + attendu - autres,
        name: p.name, service: !isStocked(p.product_type), type: TYPE_LABEL[p.product_type ?? "storable"] ?? "Service", total: ws.reduce((s, w) => s + w.quantity, 0), warehouses: ws,
        product_code: p.product_code ?? null, brand: p.brand ?? null,
        packaging: p.packaging === "Autre" ? p.packaging_other ?? "Autre" : p.packaging ?? null, unit: unit?.name ?? null,
      }
    }
    return NextResponse.json({ products: out })
  } catch (err) {
    return errorResponse(err)
  }
}
