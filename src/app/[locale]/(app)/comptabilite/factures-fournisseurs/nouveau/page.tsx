import { createCompanyClient, getCompanySchema } from "@/lib/company"
import { createAdminClient } from "@/lib/supabase/admin"
import { loadTerms } from "@/lib/purchase-server"
import { costLabel, taxRateOf } from "@/lib/purchase"
import NouvelleFactureFournisseurClient from "./NouvelleFactureFournisseurClient"

interface PageProps {
  params: Promise<{ locale: string }>
  searchParams: Promise<Record<string, string>>
}

export default async function NouvelleFactureFournisseurPage({ params, searchParams }: PageProps) {
  const { locale } = await params
  const sp = await searchParams
  const { db } = await createCompanyClient()
  const schema = await getCompanySchema()
  const admin = createAdminClient().schema(schema)

  const [{ data: treasuryAccounts }, { data: suppliersData }] = await Promise.all([
    db.from("treasury_accounts").select("id, name, type, currency").eq("is_active", true).order("name"),
    admin.from("suppliers").select("id, name, currency, payment_terms").eq("is_active", true).order("name"),
  ])

  const suppliers = (suppliersData ?? []).map(s => ({
    id: s.id,
    name: s.name,
    currency: s.currency ?? "USD",
    payment_terms: s.payment_terms ?? null,
  }))

  // Pré-remplissage depuis un bon de commande
  // the order gives its supplier, currency and prices; the number to type is the one printed by the supplier on its invoice
  let prefill = null
  if (sp.order_id) {
    const [{ data: poLines }, { data: po }, { data: receptions }, { data: costs }, terms] = await Promise.all([
      db.from("purchase_order_lines").select("id, description, quantity, fob_unit_price, position").eq("order_id", sp.order_id).order("position"),
      db.from("purchase_orders").select("number, supplier_id, supplier_name, currency, global_discount_pct").eq("id", sp.order_id).maybeSingle(),
      db.from("purchase_receptions").select("id, number, purchase_reception_lines(order_line_id, quantity)").eq("order_id", sp.order_id).order("created_at"),
      db.from("purchase_costs").select("id, type, label, amount, currency").eq("order_id", sp.order_id),
      loadTerms(db, sp.order_id),
    ])
    if (po) {
      const factor = 1 - Number(po.global_discount_pct ?? 0) / 100
      const round = (v: number) => String(["GNF", "XOF"].includes(po.currency) ? Math.round(v) : Math.round(v * 100) / 100)
      const tax = String(taxRateOf(terms) ?? 0)
      const reception = (receptions ?? []).find(r => r.id === sp.reception_id)
      const received = new Map<string, number>()
      for (const l of (reception?.purchase_reception_lines ?? []) as { order_line_id: string; quantity: number }[]) received.set(l.order_line_id, (received.get(l.order_line_id) ?? 0) + Number(l.quantity))
      prefill = {
        order_id: sp.order_id, order_number: po.number as string, reception_id: reception?.id ?? null,
        receptions: (receptions ?? []).map(r => ({ id: r.id as string, number: r.number as string })),
        supplier: po.supplier_name ?? "", supplier_id: po.supplier_id ?? null, currency: po.currency as string, reference: "",
        lines: [
          ...(poLines ?? []).filter(l => !reception || received.has(l.id)).map(l => ({ description: l.description, quantity: String(reception ? received.get(l.id) : Number(l.quantity)), unit_price: round(Number(l.fob_unit_price) * factor), tax_rate: tax })),
          // fees the supplier invoices itself: on the invoice of the whole order
          ...(reception ? [] : (costs ?? []).filter(c => terms.supplier_cost_ids.includes(c.id) && (c.currency ?? po.currency) === po.currency).map(c => ({ description: c.label || costLabel(c.type), quantity: "1", unit_price: round(Number(c.amount)), tax_rate: tax }))),
        ],
      }
    }
  }

  return (
    <NouvelleFactureFournisseurClient key={`${sp.order_id ?? ""}${sp.reception_id ?? ""}`}
      locale={locale}
      treasuryAccounts={treasuryAccounts ?? []}
      prefill={prefill}
      suppliers={suppliers}
    />
  )
}
