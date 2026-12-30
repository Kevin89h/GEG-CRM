import { NextRequest, NextResponse } from "next/server"
import { createAdminClient, createSchemaClient } from "@/lib/supabase/admin"
import { getCompanySchema } from "@/lib/company"
import { errorResponse, requirePermission, requireSchemaAccess } from "@/lib/access"
import { loadTerms, refuse } from "@/lib/purchase-server"
import { costLabel, purchaseStage, taxRateOf } from "@/lib/purchase"
import { joinOne } from "@/lib/fetch-all"
import { renderPurchaseOrderPdf } from "@/lib/pdf/renderPurchaseOrderPdf"

export const maxDuration = 60
export const runtime = "nodejs"

// GET — the purchase order for the supplier, opened in the browser (reading, download, printing). Purchase prices:
// "achats.voir" AND "produits.prix_achat". Only fees invoiced by the supplier are printed; third-party ones are internal.
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params
    const schema = await getCompanySchema()
    await requireSchemaAccess(schema)
    await requirePermission("achats.voir", schema)
    await requirePermission("produits.prix_achat", schema)
    const db = createSchemaClient(schema), pub = createAdminClient()
    const { data: o } = await db.from("purchase_orders")
      .select("number, status, currency, order_date, expected_date, supplier_id, supplier_name, incoterm, notes, terms_conditions, global_discount_pct").eq("id", id).maybeSingle()
    if (!o) return refuse("Commande introuvable", 404)
    const [{ data: lines }, { data: costs }, terms, { data: supplier }, { data: company }] = await Promise.all([
      db.from("purchase_order_lines").select("description, quantity, fob_unit_price, product:products(product_code, packaging, packaging_other)").eq("order_id", id).order("position").order("id"),
      db.from("purchase_costs").select("id, type, label, amount, currency").eq("order_id", id),
      loadTerms(db, id),
      o.supplier_id ? db.from("suppliers").select("address, city, country, phone, email").eq("id", o.supplier_id).maybeSingle() : Promise.resolve({ data: null }),
      pub.from("companies").select("id").eq("schema_name", schema).maybeSingle(),
    ])
    const { data: docSettings } = company ? await pub.from("document_settings").select("*").eq("company_id", company.id).maybeSingle() : { data: null }
    const stage = purchaseStage(o.status), rate = taxRateOf(terms)
    const bytes = await renderPurchaseOrderPdf({
      number: o.number, mention: stage === "draft" ? "BROUILLON - sans engagement" : stage === "cancelled" ? "ANNULÉ" : null,
      currency: o.currency, orderDate: o.order_date ?? new Date().toISOString(), expectedDate: o.expected_date, paymentDue: terms.payment_due,
      supplier: { name: o.supplier_name ?? "", lines: supplier ? [supplier.address, [supplier.city, supplier.country].filter(Boolean).join(", "), [supplier.phone, supplier.email].filter(Boolean).join(" - ")].filter(Boolean) as string[] : [] },
      supplierReference: terms.supplier_reference, incoterm: o.incoterm,
      lines: (lines ?? []).map(l => { const p = joinOne<{ product_code: string | null; packaging: string | null; packaging_other: string | null }>(l.product)
        return { code: p?.product_code ?? "", description: l.description ?? "", packaging: (p?.packaging === "Autre" ? p.packaging_other : p?.packaging) ?? "", quantity: Number(l.quantity), price: Number(l.fob_unit_price) } }),
      discountPct: Number(o.global_discount_pct ?? 0),
      fees: (costs ?? []).filter(c => terms.supplier_cost_ids.includes(c.id) && (c.currency ?? o.currency) === o.currency).map(c => ({ label: c.label || costLabel(c.type), amount: Number(c.amount) })),
      taxRate: rate, taxLabel: rate == null ? null : rate === 0 ? "Sans taxe" : `Taxe (${rate} %)`,
      notes: o.notes, conditions: o.terms_conditions, docSettings: docSettings as Record<string, unknown> | null,
    })
    return new NextResponse(bytes as unknown as BodyInit, { headers: { "Content-Type": "application/pdf", "Cache-Control": "no-store", "Content-Disposition": `inline; filename="Bon de commande ${o.number}.pdf"` } })
  } catch (err) {
    return errorResponse(err)
  }
}
