import { NextRequest, NextResponse } from "next/server"
import { createSchemaClient } from "@/lib/supabase/admin"
import { getCompanySchema } from "@/lib/company"
import { errorResponse, requirePermission, requireSchemaAccess } from "@/lib/access"
import { stockEngine } from "@/lib/stock-engine"
import { COST_TYPES, costLabel } from "@/lib/purchase"
import { refuse } from "@/lib/purchase-server"

// POST { preview, note, partial, goods: { amount, invoice_ref }, costs: [{ id | type, label, currency, amount, invoice_ref }] }
// AR-6 (GEG 29/12/2026): the final invoices are in, the provisional costs become final. One database function does the
// whole computation (achats_finaliser_couts); "preview" returns the same figures and writes nothing. Admin / Super admin.
// The exits already made are never revalued: their gap is only recorded, to be confirmed with the accountant.
type Cost = { id?: string; type?: string; label?: string; currency?: string; amount?: unknown; invoice_ref?: string }
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params
    const schema = await getCompanySchema()
    const access = await requireSchemaAccess(schema)
    await requirePermission("stock.valeur_corriger", schema)
    await requirePermission("produits.prix_achat", schema)
    const body = await req.json() as { preview?: boolean; note?: string; partial?: boolean; goods?: { amount?: unknown; invoice_ref?: string }; costs?: Cost[] }
    const amount = (v: unknown) => (v === "" || v == null || !(Number(v) >= 0) ? null : Number(v))
    const costs = []
    for (const c of Array.isArray(body.costs) ? body.costs : []) {
      const name = c.label || costLabel(c.type ?? "")
      if (amount(c.amount) == null) return refuse(`Frais « ${name} » : saisissez le montant définitif, ou 0 s'il n'a pas été facturé`, 400)
      if (!c.id && !COST_TYPES.some(t => t.value === c.type)) return refuse("Choisissez la nature du frais ajouté", 400)
      costs.push({ id: c.id ?? null, type: c.type, label: c.label || costLabel(c.type ?? ""), currency: c.currency ?? null, amount: amount(c.amount), invoice_ref: String(c.invoice_ref ?? "").trim().slice(0, 120) })
    }
    const goods = amount(body.goods?.amount)
    if (goods == null) return refuse("Saisissez le montant définitif HT des marchandises", 400)
    const r = await stockEngine(createSchemaClient(schema), "achats_finaliser_couts", {
      p_order: id, p_costs: costs, p_goods: { amount: goods, invoice_ref: String(body.goods?.invoice_ref ?? "").trim().slice(0, 120) },
      p_user: access.userId, p_note: String(body.note ?? "").trim().slice(0, 1000), p_partial: body.partial === true, p_preview: body.preview !== false,
    })
    return r.ok ? NextResponse.json(r.data) : r.response
  } catch (err) {
    return errorResponse(err)
  }
}
