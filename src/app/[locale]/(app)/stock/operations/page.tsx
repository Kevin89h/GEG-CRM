import { createCompanyClient } from "@/lib/company"
import OperationsClient, { type Op, type OpLine } from "./OperationsClient"

// Chantier stock (décisions GEG du 03/12/2026) : transferts en deux étapes (AR-2), consommation interne (AR-4),
// retours clients / fournisseurs et mise au rebut (AR-5, D-A). Un brouillon n'a aucun effet sur le stock ; la
// validation passe par une seule fonction de la base qui contrôle tout (stock, plafonds, droits) ou ne fait rien.
// Listes : les 200 opérations les plus récentes de chaque type (l'historique complet reste dans les mouvements).
const LIMIT = 200

type Row = Record<string, unknown>
export default async function OperationsPage({ searchParams }: { searchParams: Promise<{ onglet?: string }> }) {
  const { onglet } = await searchParams
  const { db } = await createCompanyClient()

  const [wh, pr, pf, tr, co, sc, rc, rf] = await Promise.all([
    db.from("warehouses").select("id, name, kind, is_active").order("name"),
    db.from("products").select("id, name, product_code, reference, product_type, is_active").not("product_type", "in", "(service,discount)").order("name"),
    db.schema("public").from("profiles").select("id, full_name, email"),
    db.from("stock_transfers").select("*, stock_transfer_lines(id, product_id, quantity, qty_sent, qty_received, gap_reason)").order("created_at", { ascending: false }).limit(LIMIT),
    db.from("internal_consumptions").select("*, internal_consumption_lines(id, product_id, quantity)").order("created_at", { ascending: false }).limit(LIMIT),
    db.from("stock_scraps").select("*, stock_scrap_lines(id, product_id, quantity)").order("created_at", { ascending: false }).limit(LIMIT),
    db.from("customer_returns").select("*, invoices!customer_returns_invoice_id_fkey(number), customer_return_lines(id, product_id, quantity, condition)").order("created_at", { ascending: false }).limit(LIMIT),
    db.from("supplier_returns").select("*, purchase_orders(number, supplier_name), supplier_return_lines(id, product_id, quantity)").order("created_at", { ascending: false }).limit(LIMIT),
  ])

  const who = new Map(((pf.data ?? []) as { id: string; full_name: string | null; email: string | null }[]).map(p => [p.id, p.full_name || p.email || ""]))
  const whs = (wh.data ?? []) as { id: string; name: string; kind: string; is_active: boolean }[]
  const whName = new Map(whs.map(w => [w.id, w.name]))
  const products = ((pr.data ?? []) as { id: string; name: string; product_code: string | null; reference: string | null; is_active: boolean }[])
  const pName = new Map(products.map(p => [p.id, p.name]))
  const ln = (rows: unknown, extra?: (r: Row) => Partial<OpLine>): OpLine[] => ((rows ?? []) as Row[]).map(r => ({
    id: r.id as string, productId: r.product_id as string, product: pName.get(r.product_id as string) ?? "—", quantity: Number(r.quantity), ...extra?.(r),
  }))
  const base = (r: Row, kind: Op["kind"]): Op => ({
    id: r.id as string, kind, number: (r.number as string | null) ?? null, status: r.status as string,
    warehouse: whName.get((r.warehouse_id ?? r.from_warehouse_id) as string) ?? "—", createdBy: who.get(r.created_by as string) ?? "",
    createdAt: r.created_at as string, validatedBy: r.validated_by ? who.get(r.validated_by as string) ?? "" : null, lines: [], info: "",
  })

  const ops: Op[] = [
    ...((tr.data ?? []) as Row[]).map(r => ({
      ...base(r, "transfert"), toWarehouse: whName.get(r.to_warehouse_id as string) ?? "—",
      validatedBy: r.gap_validated_by ? who.get(r.gap_validated_by as string) ?? "" : null,
      info: [r.notes, r.gap_note ? `Écart validé : ${r.gap_note}` : null].filter(Boolean).join(" — "),
      lines: ln(r.stock_transfer_lines, l => ({ sent: Number(l.qty_sent), received: Number(l.qty_received), gapReason: (l.gap_reason as string | null) ?? null })),
    })),
    ...((co.data ?? []) as Row[]).map(r => ({ ...base(r, "consommation"), info: `${r.reason} — ${r.beneficiary_type} : ${r.beneficiary} (responsable ${who.get(r.responsible_user as string) ?? ""})`, lines: ln(r.internal_consumption_lines) })),
    ...((sc.data ?? []) as Row[]).map(r => ({ ...base(r, "rebut"), info: `${r.reason} — ${r.justification}`, lines: ln(r.stock_scrap_lines) })),
    ...((rc.data ?? []) as Row[]).map(r => ({
      ...base(r, "retour_client"), info: `Facture ${(r.invoices as Row | null)?.number ?? ""} — ${r.reason}${r.credit_note_id ? " — avoir lié" : ""}`,
      lines: ln(r.customer_return_lines, l => ({ condition: l.condition as string })),
    })),
    ...((rf.data ?? []) as Row[]).map(r => ({
      ...base(r, "retour_fournisseur"),
      info: `Commande ${(r.purchase_orders as Row | null)?.number ?? ""} (${(r.purchase_orders as Row | null)?.supplier_name ?? ""}) — ${r.reason} — avoir fournisseur : ${r.credit_status}${r.supplier_credit_ref ? ` (${r.supplier_credit_ref})` : ""}`,
      lines: ln(r.supplier_return_lines),
    })),
  ]

  return (
    <OperationsClient
      tab={onglet ?? "transferts"}
      warehouses={whs.filter(w => w.is_active && w.kind === "physical").map(w => ({ id: w.id, name: w.name }))}
      products={products.filter(p => p.is_active).map(p => ({ id: p.id, name: p.name, code: p.product_code ?? p.reference }))}
      ops={ops}
      limit={LIMIT}
    />
  )
}
