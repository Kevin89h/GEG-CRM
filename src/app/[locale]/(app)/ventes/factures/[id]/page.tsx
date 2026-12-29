import { createCompanyClient } from "@/lib/company"
import { createClient } from "@/lib/supabase/server"
import { getCompanySchema } from "@/lib/company"
import { notFound } from "next/navigation"
import FactureDetailClient from "./FactureDetailClient"
import { currentPerms } from "@/lib/current-perms"

export default async function FactureDetailPage({ params }: { params: Promise<{ locale: string; id: string }> }) {
  const { locale, id } = await params
  let { db, schema } = await createCompanyClient()
  const publicSupa = await createClient()

  // Try to find the invoice in the current schema; fall back to geg_guinee if needed
  const INV_SELECT = "id, number, status, currency, account_id, issue_date, due_date, notes, internal_notes, order_id"
  let { data: inv } = await db.from("invoices").select(INV_SELECT).eq("id", id).single()

  if (!inv && schema !== "geg_guinee") {
    const supabase = await createClient()
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const fallbackDb = (supabase as any).schema("geg_guinee") as typeof supabase
    const { data: fallbackInv } = await fallbackDb.from("invoices").select(INV_SELECT).eq("id", id).single()
    if (fallbackInv) {
      inv = fallbackInv
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      db = fallbackDb as any
      schema = "geg_guinee"
    }
  }

  if (!inv) notFound()

  const { data: company } = await publicSupa.from("companies").select("id").eq("schema_name", schema).single()
  const { data: docSettings } = company
    ? await publicSupa.from("document_settings").select("*").eq("company_id", company.id).maybeSingle()
    : { data: null }

  const [{ data: lines }, { data: payments }, { data: treasuryAccounts }] = await Promise.all([
    db.from("invoice_lines")
      .select("id, product_id, description, quantity, unit_price, discount, position, tva_rate, line_type")
      .eq("invoice_id", id)
      .order("position"),
    db.from("payments")
      .select("id, amount, currency, method, reference, notes, paid_at, exchange_rate, amount_in_invoice_currency")
      .eq("invoice_id", id)
      .order("paid_at", { ascending: false }),
    db.from("treasury_accounts")
      .select("id, name, type, currency")
      .eq("is_active", true)
      .order("name"),
  ])

  const warehouses: { id: string; name: string; city: string | null }[] = []
  // A1: delivery notes of the invoice, its delivery state and, per goods line, delivered / remaining quantities
  const [{ data: dnRows }, { data: dState }, { data: dLines }] = await Promise.all([
    db.from("delivery_notes").select("id, number, status, delivery_date").eq("invoice_id", id).order("created_at"),
    db.from("invoice_delivery_status").select("delivery_state, remaining_qty, draft_notes").eq("invoice_id", id).maybeSingle(),
    db.from("invoice_line_delivery").select("invoice_line_id, delivered, remaining").eq("invoice_id", id),
  ])
  // R1: active catalogue sheets, to link the old free lines of a DRAFT invoice
  // R1 also: « Ajouter une ligne » creates the line from its catalogue sheet, so the sheets are loaded for any invoice still editable
  // (GEG Singapour has no product code: fallback on the common columns)
  const needSheets = inv.status !== "cancelled"
  const sheetQuery = (cols: string) => db.from("products").select(cols).eq("is_active", true).or("packaging_status.is.null,packaging_status.neq.a_valider").order("name")
  let linkProducts: unknown[] | null = []
  if (needSheets) {
    const first = await sheetQuery("id, name, product_code")
    linkProducts = first.error ? ((await sheetQuery("id, name")).data ?? []) : first.data
  }
  const deliveryNotes = (dnRows ?? []) as { id: string; number: string; status: string; delivery_date: string | null }[]
  const delivery = dState ? {
    state: dState.delivery_state as "non_livree" | "partielle" | "livree" | "sans_marchandise" | "avoir" | "annulee" | "annulee_par_avoir" | "brouillon",
    remaining: Number(dState.remaining_qty),
    draftNotes: Number(dState.draft_notes),
    lines: Object.fromEntries(((dLines ?? []) as { invoice_line_id: string; delivered: number; remaining: number }[]).map(l => [l.invoice_line_id, { delivered: Number(l.delivered), remaining: Number(l.remaining) }])),
  } : undefined

  const { data: account } = inv.account_id
    ? await db.from("accounts").select("name, country").eq("id", inv.account_id).single()
    : { data: null }

  // Fetch salesperson from linked sales_order
  let salesperson: { full_name: string } | null = null
  if (inv.order_id) {
    const { data: linkedOrder } = await db.from("sales_orders")
      .select("salesperson_id")
      .eq("id", inv.order_id)
      .single()
    if (linkedOrder?.salesperson_id) {
      const { data: emp } = await db.from("employees")
        .select("full_name")
        .eq("id", linkedOrder.salesperson_id)
        .single()
      if (emp) salesperson = emp
    }
  }

  // Calcul totaux depuis les lignes
  const linesData = lines ?? []
  const total_ht = linesData.reduce((s, l) => {
    return s + (Number(l.quantity) || 0) * (Number(l.unit_price) || 0) * (1 - (Number(l.discount) || 0) / 100)
  }, 0)
  const total_ttc = linesData.reduce((s, l) => {
    const lineHT = (Number(l.quantity) || 0) * (Number(l.unit_price) || 0) * (1 - (Number(l.discount) || 0) / 100)
    return s + lineHT * (1 + (Number(l.tva_rate) || 0) / 100)
  }, 0)
  const total_paid = (payments ?? []).reduce((s, p) =>
    s + Number(p.amount_in_invoice_currency ?? p.amount), 0)
  const balance = total_ttc - total_paid

  const invoice = {
    id: inv.id,
    number: inv.number,
    status: inv.status,
    currency: inv.currency,
    issue_date: inv.issue_date,
    due_date: inv.due_date ?? null,
    notes: inv.notes ?? null,
    // Never printed: shown only on the detail screen (E2)
    internal_notes: inv.internal_notes ?? null,
    total_ht,
    total_ttc,
    total_paid,
    balance,
    account_id: inv.account_id ?? null,
    account: account ?? null,
    salesperson: salesperson ?? null,
    lines: linesData,
    payments: payments ?? [],
  }

  return (
    <FactureDetailClient
      invoice={invoice}
      locale={locale}
      treasuryAccounts={treasuryAccounts ?? []}
      warehouses={warehouses}
      deliveryNotes={deliveryNotes}
      delivery={delivery}
      linkProducts={(linkProducts ?? []) as { id: string; name: string; product_code: string | null }[]}
      docSettings={docSettings ?? {}}
      perms={await currentPerms()}
    />
  )
}
