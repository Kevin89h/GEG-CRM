import { notFound } from "next/navigation"
import { createCompanyClient } from "@/lib/company"
import { createAdminClient } from "@/lib/supabase/admin"
import { hasPermission } from "@/lib/access"
import { depotLabel } from "@/lib/depots"
import { fetchAll, fetchByIds, joinOne } from "@/lib/fetch-all"
import { readEvents, loadTaxParams, loadTerms, seesPurchasePrices } from "@/lib/purchase-server"
import { EXCLUDED_COSTS, PRICE_GAP, entersStock, purchaseAmounts, purchaseStage } from "@/lib/purchase"
import { offStockLabel } from "@/lib/product-labels"
import AchatDetailClient, { type OrderView } from "./AchatDetailClient"

type Ev = { id: string; event_type: string; payload: Record<string, unknown> | null; created_at: string; user_id: string | null }
type Rec = { id: string; number: string; received_at: string; notes: string | null; user_id: string | null; purchase_reception_lines: { order_line_id: string | null; description: string; quantity: number; warehouse_id: string | null; cost_unit: number | null; cost_unit_initial: number | null; cost_provisional: boolean | null }[] }

// Everything is computed here. A user without "produits.prix_achat" receives quantities only (AR-16): no price, fee,
// cost, supplier invoice nor file that may show them.
export default async function AchatDetailPage({ params, searchParams }: { params: Promise<{ locale: string; id: string }>; searchParams: Promise<{ message?: string; onglet?: string }> }) {
  const [{ locale, id }, sp] = await Promise.all([params, searchParams])
  const { db, schema } = await createCompanyClient()
  const { data: o } = await db.from("purchase_orders").select("*").eq("id", id).maybeSingle()
  if (!o) notFound()
  const [prices, invoicePerm] = await Promise.all([seesPurchasePrices(), hasPermission("factures_fournisseurs.voir")])
  const seeInvoices = prices && invoicePerm

  const [lines, { data: costRows }, { data: whs }, receptions, events, terms, { data: company }, { data: profiles }, taxParams, { data: closure }, invoices] = await Promise.all([
    fetchAll<{ id: string; product_id: string | null; description: string; quantity: number; fob_unit_price: number; qty_received: number | null; product: unknown }>(() => db.from("purchase_order_lines")
      .select("id, product_id, description, quantity, fob_unit_price, qty_received, product:products(product_code, reference, name, packaging, packaging_other, product_type, unit:units!products_unit_id_fkey(name))").eq("order_id", id).order("position").order("id")),
    db.from("purchase_costs").select("id, type, label, amount, currency, amount_provisional, invoice_ref").eq("order_id", id),
    db.from("warehouses").select("id, name, kind, is_active").order("name"),
    fetchAll<Rec>(() => db.from("purchase_receptions").select("id, number, received_at, notes, user_id, purchase_reception_lines(order_line_id, description, quantity, warehouse_id, cost_unit, cost_unit_initial, cost_provisional)").eq("order_id", id).order("created_at")),
    readEvents<Ev>(q => q.select("id, event_type, payload, created_at, user_id").eq("order_id", id).order("created_at", { ascending: false }).order("id"), db),
    loadTerms(db, id),
    db.schema("public").from("companies").select("currency").eq("schema_name", schema).maybeSingle(),
    db.schema("public").from("profiles").select("id, full_name, email"),
    loadTaxParams(db),
    prices ? db.from("purchase_cost_closures").select("*").eq("order_id", id).maybeSingle() : { data: null },
    seeInvoices ? fetchAll<{ id: string; number: string; reference: string | null; invoice_date: string | null; due_date: string | null; total_ht: number; tax_amount: number | null; total_ttc: number; currency: string; status: string; reception_id: string | null; payments: { amount: number }[] }>(
      () => db.from("supplier_invoices").select("id, number, reference, invoice_date, due_date, total_ht, tax_amount, total_ttc, currency, status, reception_id, payments:supplier_payments(amount)").eq("purchase_order_id", id).order("created_at")) : [],
  ])
  const today = new Date().toISOString().slice(0, 10)
  const companyCurrency = (company?.currency as string) ?? "GNF"
  const who = new Map(((profiles ?? []) as { id: string; full_name: string | null; email: string | null }[]).map(p => [p.id, p.full_name || (p.email ?? "").split("@")[0]]))
  const wh = new Map(((whs ?? []) as { id: string; name: string; kind: string }[]).map(w => [w.id, depotLabel(w.name, w.kind)]))
  const [docs, costOf] = await Promise.all([
    fetchByIds<{ id: string; source_id: string; status: string; proof_name: string | null; proof_expected_from: string | null }>(receptions.map(r => r.id), p => db.from("stock_documents").select("id, source_id, status, proof_name, proof_expected_from").eq("doc_type", "BR").in("source_id", p).order("id")),
    // forecast cost: the very function the stock engine applies at reception (AR-6)
    prices ? Promise.all(lines.map(async l => [l.id, (await db.rpc("cout_approche", { p_line: l.id, p_date: today })).data as { company: number | null; rate: number | null } | null] as const)).then(x => new Map(x)) : new Map<string, { company: number | null; rate: number | null } | null>(),
  ])
  const discount = Number(o.global_discount_pct ?? 0)
  const costs = ((costRows ?? []) as { id: string; type: string; label: string; amount: number; currency: string | null; amount_provisional: number | null; invoice_ref: string | null }[]).map(c => ({ ...c, amount: Number(c.amount), currency: c.currency ?? o.currency }))
  const amounts = purchaseAmounts({ discountPct: discount, currency: o.currency }, lines.map(l => ({ quantity: Number(l.quantity), price: Number(l.fob_unit_price), stock: entersStock(l.product_id, joinOne<{ product_type: string | null }>(l.product as never)?.product_type) })), costs, terms)

  // direct supplier → customer delivery (M3): invoice lines of these products still to deliver
  const open = await fetchByIds<{ invoice_line_id: string; invoice_id: string; product_id: string; description: string; remaining: number }>(["confirmed", "ordered", "in_transit", "partial"].includes(o.status) ? lines.map(l => l.product_id) : [],
    p => db.from("invoice_line_delivery").select("invoice_line_id, invoice_id, product_id, description, remaining").in("product_id", p).gt("remaining", 0).order("invoice_line_id"))
  const invs = await fetchByIds<{ id: string; number: string; account: unknown }>(open.map(l => l.invoice_id), p => db.from("invoices").select("id, number, account:accounts(name)").in("id", p).in("status", ["sent", "partial", "paid"]).order("id"))
  const invOf = new Map(invs.map(i => [i.id, i]))

  const requestOf = new Map(events.filter(e => e.event_type === "reception_request" && e.payload?.reception_id).map(e => [e.payload!.reception_id as string, e.payload!]))
  const supplierFile = new Map([...events].reverse().filter(e => e.event_type === "supplier_bl_file").map(e => [e.payload?.reception_id as string, e.payload?.name as string]))
  const { data: legacy } = prices ? await createAdminClient().storage.from("documents").list(`achats/${id}`) : { data: [] }

  const productOf = (lineId: string | null) => { const l = lines.find(x => x.id === lineId); return { productId: l?.product_id ?? null, code: joinOne(l?.product as { product_code: string | null } | null)?.product_code ?? null } }
  const view: OrderView = {
    id, number: o.number, stage: purchaseStage(o.status), supplier: o.supplier_name ?? "-", currency: o.currency, companyCurrency,
    orderDate: o.order_date, expectedDate: o.expected_date, paymentDue: terms.payment_due, supplierReference: terms.supplier_reference, incoterm: o.incoterm, project: o.project_code,
    notes: o.notes, conditions: o.terms_conditions, discount, costsFinal: !!o.costs_final, prices, seeInvoices, taxSet: !!o.tax_regime, taxParams: prices ? taxParams : [],
    closure: closure ? { at: closure.closed_at, by: who.get(closure.closed_by) ?? "-", note: closure.note, goodsOrdered: Number(closure.goods_ordered), goodsFinal: Number(closure.goods_final), goodsRef: closure.goods_invoice_ref, gapHeld: Number(closure.gap_held), gapOut: Number(closure.gap_out), toConfirm: closure.gap_out_status === "a_confirmer_comptable", lines: closure.lines, physical: closure.physical ?? null } : null,
    terms: prices ? terms : null, amounts: prices ? amounts : null,
    history: prices ? [
      o.commission_client ? `Commission client : ${o.commission_client} %` : null,
      o.pret_montant ? `Prêt inter-entités : ${Number(o.pret_montant).toLocaleString("fr")} ${o.pret_devise ?? ""}${o.pret_entite ? ` (${o.pret_entite})` : ""}` : null,
      Number(o.freight_cost) && !costs.length ? `Fret saisi avant les frais annexes : ${Number(o.freight_cost).toLocaleString("fr")} ${o.currency}` : null,
    ].filter(Boolean) as string[] : [],
    lines: lines.map(l => {
      const p = joinOne<Record<string, unknown>>(l.product as Record<string, unknown> | null)
      const c = costOf.get(l.id)
      const goods = c?.rate != null ? Number(l.fob_unit_price) * (1 - discount / 100) * Number(c.rate) : null
      const got = receptions.flatMap(r => r.purchase_reception_lines).filter(r => r.order_line_id === l.id)
      return {
        id: l.id, productId: l.product_id, code: (p?.product_code as string) ?? null, reference: (p?.reference as string) ?? null, name: (p?.name as string) ?? l.description, description: l.description,
        packaging: ((p?.packaging === "Autre" ? p?.packaging_other : p?.packaging) as string) ?? null, unit: (joinOne(p?.unit as { name: string } | null)?.name) ?? null, service: !entersStock(l.product_id, p?.product_type as string | null), kind: offStockLabel(l.product_id, p?.product_type as string | null), type: (p?.product_type as string) ?? null,
        ordered: Number(l.quantity), received: Math.max(Number(l.qty_received ?? 0), got.reduce((s, r) => s + Number(r.quantity), 0)),
        price: prices ? Number(l.fob_unit_price) : null, feePerUnit: prices && c?.company != null && goods != null ? Number(c.company) - goods : null, costPerUnit: prices && c?.company != null ? Number(c.company) : null,
      }
    }),
    costs: prices ? costs.map(({ amount_provisional, invoice_ref, ...c }) => ({ ...c, provisional: amount_provisional == null ? null : Number(amount_provisional), invoiceRef: invoice_ref, bySupplier: c.type === PRICE_GAP || terms.supplier_cost_ids.includes(c.id), excluded: EXCLUDED_COSTS.includes(c.type) })) : [],
    receptions: receptions.map(r => {
      const q = requestOf.get(r.id), d = docs.find(x => x.source_id === r.id)
      return {
        id: r.id, number: r.number, date: (q?.date as string) ?? r.received_at.slice(0, 10), recordedAt: r.received_at, by: who.get(r.user_id ?? "") ?? "-",
        supplierBl: (q?.supplier_bl as string) ?? null, supplierBlDate: (q?.supplier_bl_date as string) ?? null, reserves: (q?.reserves as string) ?? r.notes, supplierFile: supplierFile.get(r.id) ?? null,
        documentId: d?.id ?? null, signed: d?.status === "cloture", proofName: d?.proof_name ?? null, provisional: r.purchase_reception_lines.some(l => l.cost_provisional),
        lines: r.purchase_reception_lines.map(l => ({ description: l.description, ...productOf(l.order_line_id), quantity: Number(l.quantity), warehouse: l.warehouse_id ? wh.get(l.warehouse_id) ?? "-" : "Sans stock", cost: prices && l.cost_unit != null ? Number(l.cost_unit) : null, costInitial: prices && l.cost_unit_initial != null ? Number(l.cost_unit_initial) : null })),
      }
    }),
    invoices: invoices.map(i => ({
      id: i.id, number: i.number, reference: i.reference, date: i.invoice_date, dueDate: i.due_date, ht: Number(i.total_ht), tax: Number(i.tax_amount ?? 0), ttc: Number(i.total_ttc), currency: i.currency, cancelled: i.status === "cancelled",
      paid: i.status === "paid" ? Number(i.total_ttc) : i.payments.reduce((s, p) => s + Number(p.amount), 0), reception: receptions.find(r => r.id === i.reception_id)?.number ?? null,
    })),
    files: prices ? [
      ...events.filter(e => e.event_type === "attachment").map(e => ({ name: String(e.payload?.name ?? "Pièce"), href: `/api/achats/${id}/pieces?piece=${e.id}`, info: `${who.get(e.user_id ?? "") ?? ""}, ${new Date(e.created_at).toLocaleDateString("fr-FR", { timeZone: "Africa/Conakry" })}` })),
      ...(legacy ?? []).filter(f => f.name !== ".emptyFolderPlaceholder").map(f => ({ name: f.name, href: `/api/achats/${id}/pieces?ancien=${encodeURIComponent(f.name)}`, info: "" })),
    ] : [],
    internalNotes: events.filter(e => e.event_type === "note").map(e => ({ id: e.id, text: String(e.payload?.text ?? ""), by: who.get(e.user_id ?? "") ?? "-", at: e.created_at })),
    activity: events.filter(e => !["note", "terms"].includes(e.event_type) && !(e.event_type === "reception_request")).map(e => ({ id: e.id, type: e.event_type, payload: prices || !["cost_change", "costs_final", "tax_set"].includes(e.event_type) ? e.payload ?? {} : {}, by: who.get(e.user_id ?? "") ?? "-", at: e.created_at })),
    shipment: (events.find(e => e.event_type === "shipment")?.payload?.date as string) ?? null,
    warehouses: ((whs ?? []) as { id: string; name: string; kind: string; is_active: boolean }[]).filter(w => w.is_active && w.kind === "physical").map(w => ({ id: w.id, name: depotLabel(w.name) })),
    directId: ((whs ?? []) as { id: string; kind: string; is_active: boolean }[]).find(w => w.is_active && w.kind === "direct")?.id ?? null,
    directTargets: open.filter(l => invOf.has(l.invoice_id)).map(l => { const i = invOf.get(l.invoice_id)!; return { id: l.invoice_line_id, productId: l.product_id, remaining: Number(l.remaining), label: [i.number, joinOne(i.account as { name: string } | null)?.name, l.description].filter(Boolean).join(" - ") } }),
  }
  return <AchatDetailClient locale={locale} o={view} today={today} message={sp.message ?? null} initialTab={sp.onglet === "receptions" ? "receptions" : sp.onglet === "frais" ? "frais" : "produits"} />
}
