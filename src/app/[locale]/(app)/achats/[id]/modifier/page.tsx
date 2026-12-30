import { notFound, redirect } from "next/navigation"
import { createCompanyClient } from "@/lib/company"
import { hasPermission } from "@/lib/access"
import { purchaseLists } from "@/lib/purchase-pick"
import { loadTerms, seesPurchasePrices } from "@/lib/purchase-server"
import { PurchaseForm } from "@/components/purchase/PurchaseForm"

// Edition of a draft. A validated order opens in read-only mode instead.
export default async function ModifierAchatPage({ params }: { params: Promise<{ locale: string; id: string }> }) {
  const { locale, id } = await params
  const { db } = await createCompanyClient()
  const [{ data: o }, { data: lines }, { data: costs }, terms, lists] = await Promise.all([
    db.from("purchase_orders").select("*").eq("id", id).maybeSingle(),
    db.from("purchase_order_lines").select("product_id, description, quantity, fob_unit_price").eq("order_id", id).order("position"),
    db.from("purchase_costs").select("id, type, label, amount, currency").eq("order_id", id),
    loadTerms(db, id), purchaseLists(),
  ])
  if (!o) notFound()
  // AR-16: this form shows the purchase prices
  if (!(await seesPurchasePrices())) redirect(`/${locale}/achats/${id}`)
  if (!["draft", "sent"].includes(o.status) || !(await hasPermission("achats.modifier"))) redirect(`/${locale}/achats/${id}`)
  return <PurchaseForm locale={locale} {...lists} initial={{
    id, number: o.number, supplier_id: o.supplier_id, supplier_name: o.supplier_name ?? "", currency: o.currency, order_date: o.order_date ?? "", expected_date: o.expected_date ?? "", incoterm: o.incoterm ?? "",
    discount: Number(o.global_discount_pct) ? String(Number(o.global_discount_pct)) : "", notes: o.notes ?? "", terms_conditions: o.terms_conditions ?? "", project_code: o.project_code ?? "", terms,
    lines: (lines ?? []).map(l => ({ product_id: l.product_id, description: l.description ?? "", quantity: String(Number(l.quantity)), price: String(Number(l.fob_unit_price)) })),
    costs: [
      ...(costs ?? []).filter(c => c.type !== "ecart_prix").map(c => ({ type: c.type, label: c.label ?? "", amount: String(Number(c.amount)), currency: c.currency ?? o.currency, treatment: terms.supplier_cost_ids.includes(c.id) ? "supplier" as const : "third" as const })),
      ...terms.included_costs.map(c => ({ type: c.type, label: c.label, amount: c.amount == null ? "" : String(c.amount), currency: o.currency, treatment: "included" as const })),
    ],
  }} />
}
