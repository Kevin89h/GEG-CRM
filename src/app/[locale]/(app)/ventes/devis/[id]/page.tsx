import { createCompanyClient } from "@/lib/company"
import { createClient } from "@/lib/supabase/server"
import { getCompanySchema } from "@/lib/company"
import { notFound } from "next/navigation"
import DevisDetailClient from "./DevisDetailClient"

export default async function DevisDetailPage({ params }: { params: Promise<{ locale: string; id: string }> }) {
  const { locale, id } = await params
  let { db: supabase, schema } = await createCompanyClient()
  const publicSupa = await createClient()

  const SELECT_ORDER = `id, number, status, currency, valid_until, notes, additional_info, created_at, payment_terms, client_order_ref, date_order, tva, title, project_code, commission_client, conditions_generales, terms_conditions, account:accounts(id, name, country), contact:contacts(id, first_name, last_name), salesperson:employees(full_name), lines:sales_order_lines(id, description, quantity, unit_price, discount, position, product_id, tva_exempt, line_type, print_on_pdf, print_on_delivery, qty_delivered, product:products(name, reference))`

  let { data: order } = await supabase.from("sales_orders").select(SELECT_ORDER).eq("id", id).single()

  if (!order && schema !== "geg_guinee") {
    const rawSupa = await createClient()
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const fallbackDb = (rawSupa as any).schema("geg_guinee") as typeof supabase
    const { data: fallbackOrder } = await fallbackDb.from("sales_orders").select(SELECT_ORDER).eq("id", id).single()
    if (fallbackOrder) {
      order = fallbackOrder
      supabase = fallbackDb
      schema = "geg_guinee"
    }
  }

  if (!order) notFound()

  const { data: company } = await publicSupa.from("companies").select("id").eq("schema_name", schema).single()
  const { data: docSettings } = company
    ? await publicSupa.from("document_settings").select("*").eq("company_id", company.id).maybeSingle()
    : { data: null }

  const { data: allProducts } = await supabase
    .from("products")
    .select("id, name, reference, sell_price, image_url, unit:units(name)")
    .neq("is_active", false)
    .order("name")

  // Linked documents count
  const [{ count: invoiceCount, data: invoiceData }, { count: deliveryCount }] = await Promise.all([
    supabase.from("invoices").select("id, status", { count: "exact" }).eq("order_id", id).order("created_at"),
    supabase.from("delivery_notes").select("id", { count: "exact" }).eq("order_id", id),
  ])
  const active = (invoiceData ?? []).filter(i => i.status !== "cancelled")
  const firstInvoiceId = (active[0] ?? invoiceData?.[0])?.id ?? null

  const typedOrder = {
    ...order,
    account: Array.isArray(order.account) ? order.account[0] ?? null : order.account,
    contact: Array.isArray(order.contact) ? order.contact[0] ?? null : order.contact,
    salesperson: Array.isArray(order.salesperson) ? order.salesperson[0] ?? null : (order.salesperson ?? null),
    lines: ((order.lines ?? []) as Record<string, unknown>[])
      .sort((a, b) => (a.position as number) - (b.position as number))
      .map(l => ({
        ...l,
        product: Array.isArray(l.product) ? l.product[0] ?? null : l.product,
        unit: Array.isArray(l.unit) ? l.unit[0] ?? null : (l.unit ?? null),
      })),
  }

  const typedProducts = ((allProducts ?? []) as Record<string, unknown>[]).map(p => ({
    id: p.id as string,
    name: p.name as string,
    reference: (p.reference as string | null) ?? null,
    sale_price: (p.sell_price as number | null) ?? null,
    image_url: (p.image_url as string | null) ?? null,
    unit: Array.isArray(p.unit) ? (p.unit[0] as { name: string } | null) ?? null : (p.unit as { name: string } | null),
  }))

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return <DevisDetailClient order={typedOrder as any} locale={locale} docSettings={docSettings ?? {}} activeInvoiceCount={active.length} invoiceCount={invoiceCount ?? 0} firstInvoiceId={firstInvoiceId} deliveryCount={deliveryCount ?? 0} allProducts={typedProducts} />
}
