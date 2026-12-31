import { createCompanyClient } from "@/lib/company"
import { hasPermission } from "@/lib/access"
import { fetchAll, fetchByIds, joinOne } from "@/lib/fetch-all"
import { depotLabel, labelDepots } from "@/lib/depots"
import { loadPickProducts } from "@/lib/stock-pick"
import { loadTodo } from "@/lib/stock-todo"
import { TodoTable } from "@/components/stock/TodoTable"
import OperationsClient, { type Op, type OpLine } from "./OperationsClient"

// Transfers in two steps (AR-2), internal consumption (AR-4), customer / supplier returns and scraps (AR-5, D-A).
// A draft has no effect on the stock; the validation is one database function that does everything or nothing.
// Every operation is listed, from the first one.
type Row = Record<string, unknown>
export default async function OperationsPage({ params, searchParams }: { params: Promise<{ locale: string }>; searchParams: Promise<{ onglet?: string; nouveau?: string; piece?: string; produit?: string; depot?: string }> }) {
  const [{ locale }, sp] = await Promise.all([params, searchParams])
  const { db } = await createCompanyClient()
  const all = (table: string, cols: string) => fetchAll<Row>(() => db.from(table).select(cols).order("created_at", { ascending: false }).order("id"))
  const [whs, products, levels, { data: profiles }, tr, co, sc, rc, rf, ex] = await Promise.all([
    fetchAll<{ id: string; name: string; kind: string; is_active: boolean }>(() => db.from("warehouses").select("id, name, kind, is_active").order("name").order("id")),
    loadPickProducts(db),
    fetchAll<{ product_id: string; warehouse_id: string; quantity: number }>(() => db.from("stock_levels").select("product_id, warehouse_id, quantity").neq("quantity", 0).order("id")),
    db.schema("public").from("profiles").select("id, full_name, email"),
    all("stock_transfers", "*, stock_transfer_lines(id, product_id, quantity, qty_sent, qty_received, gap_reason)"),
    all("internal_consumptions", "*, internal_consumption_lines(id, product_id, quantity)"),
    all("stock_scraps", "*, stock_scrap_lines(id, product_id, quantity)"),
    all("customer_returns", "*, invoices!customer_returns_invoice_id_fkey(number, account:accounts(name)), customer_return_lines(id, product_id, quantity, condition)"),
    all("supplier_returns", "*, purchase_orders(number, supplier_name), supplier_return_lines(id, product_id, quantity)"),
    all("stock_exceptional_moves", "*, stock_exceptional_move_lines(id, product_id, quantity)"),
  ])
  const LINES = ["stock_transfer_lines", "internal_consumption_lines", "stock_scrap_lines", "customer_return_lines", "supplier_return_lines", "stock_exceptional_move_lines"]
  const used = [...tr, ...co, ...sc, ...rc, ...rf, ...ex].flatMap(r => LINES.flatMap(k => ((r[k] ?? []) as Row[]).map(l => l.product_id as string)))
  const names = await fetchByIds<{ id: string; name: string; product_code: string | null }>(used, p => db.from("products").select("id, name, product_code").in("id", p).order("id"))
  const pName = new Map(names.map(p => [p.id, [p.product_code, p.name].filter(Boolean).join(" - ")]))
  const who = new Map(((profiles ?? []) as { id: string; full_name: string | null; email: string | null }[]).map(p => [p.id, p.full_name || (p.email ?? "").split("@")[0]]))
  const wh = new Map(whs.map(w => [w.id, depotLabel(w.name, w.kind)]))
  const ln = (rows: unknown, extra?: (r: Row) => Partial<OpLine>): OpLine[] => ((rows ?? []) as Row[]).map(r => ({ id: r.id as string, product: pName.get(r.product_id as string) ?? "-", quantity: Number(r.quantity), ...extra?.(r) }))
  const base = (r: Row, kind: Op["kind"]): Op => ({
    id: r.id as string, kind, number: (r.number as string | null) ?? null, status: r.status as string, warehouse: wh.get((r.warehouse_id ?? r.from_warehouse_id) as string) ?? "-",
    createdBy: who.get(r.created_by as string) ?? "-", createdAt: r.created_at as string, validatedBy: r.validated_by ? who.get(r.validated_by as string) ?? null : null, party: null, info: "", lines: [], files: [],
  })
  const text = (...x: unknown[]) => x.filter(Boolean).join(" - ")
  const CREDIT: Record<string, string> = { attendu: "avoir fournisseur attendu", recu: "avoir fournisseur reçu", sans_objet: "sans avoir fournisseur" }
  const TYPE: Record<string, string> = { vehicule: "Véhicule", equipement: "Équipement", service: "Service" }
  // what is already under way for the same products: shown to the Admin before the validation, to avoid a double move
  const waiting = ex.filter(r => r.status === "brouillon").flatMap(r => ((r.stock_exceptional_move_lines ?? []) as Row[]).map(l => l.product_id as string))
  const dispo = new Map((await fetchByIds<{ product_id: string; reserve: number; en_transit: number; achats_a_recevoir: number }>(waiting, p => db.from("stock_disponibilite").select("product_id, reserve, en_transit, achats_a_recevoir").in("product_id", p).order("product_id"))).map(d => [d.product_id, d]))
  const pendingOf = (r: Row) => [...new Set(((r.stock_exceptional_move_lines ?? []) as Row[]).map(l => l.product_id as string))].flatMap(p => {
    const d = dispo.get(p), name = pName.get(p) ?? "Produit"
    return d ? (r.direction === "in" ? [Number(d.achats_a_recevoir) > 0 && `${name} : ${Number(d.achats_a_recevoir).toLocaleString("fr")} à recevoir sur des achats`] : [Number(d.reserve) > 0 && `${name} : ${Number(d.reserve).toLocaleString("fr")} réservé(s) pour des clients`])
      .concat(Number(d.en_transit) > 0 && `${name} : ${Number(d.en_transit).toLocaleString("fr")} en transit entre dépôts`).filter(Boolean) as string[] : []
  })
  const ops: Op[] = [
    ...tr.map(r => ({ ...base(r, "transfert"), toWarehouse: wh.get(r.to_warehouse_id as string) ?? "-", validatedBy: r.gap_validated_by ? who.get(r.gap_validated_by as string) ?? null : null,
      info: text(r.notes, r.gap_note && `Écart validé : ${r.gap_note}`), lines: ln(r.stock_transfer_lines, l => ({ sent: Number(l.qty_sent), received: Number(l.qty_received), gapReason: (l.gap_reason as string | null) ?? null })) })),
    ...co.map(r => ({ ...base(r, "consommation"), party: `${TYPE[r.beneficiary_type as string] ?? ""} : ${r.beneficiary}`, info: text(r.reason, `responsable ${who.get(r.responsible_user as string) ?? "-"}`), lines: ln(r.internal_consumption_lines) })),
    ...sc.map(r => ({ ...base(r, "rebut"), info: text(r.reason, r.justification), lines: ln(r.stock_scrap_lines), files: ((r.attachments ?? []) as { name?: string }[]).map(a => a.name ?? "Justificatif") })),
    ...ex.map(r => ({ ...base(r, "exceptionnel"), party: r.direction === "in" ? "Entrée" : "Sortie", noProcess: r.no_process === true, pending: r.status === "brouillon" ? pendingOf(r) : [], validatedBy: who.get((r.validated_by ?? r.refused_by) as string) ?? null, info: text(r.reason, r.refusal_note && `Refus : ${r.refusal_note}`), lines: ln(r.stock_exceptional_move_lines), files: ((r.attachments ?? []) as { name?: string }[]).map(a => a.name ?? "Justificatif") })),
    ...rc.map(r => { const i = joinOne(r.invoices as { number: string; account: unknown } | null); return { ...base(r, "retour_client"), party: joinOne(i?.account as { name: string } | null)?.name ?? null, info: text(i && `Facture ${i.number}`, r.reason, r.credit_note_id && "avoir lié"), lines: ln(r.customer_return_lines, l => ({ condition: l.condition as string })) } }),
    ...rf.map(r => { const o = joinOne(r.purchase_orders as { number: string; supplier_name: string | null } | null); return { ...base(r, "retour_fournisseur"), party: o?.supplier_name ?? null, info: text(o && `Commande ${o.number}`, r.reason, CREDIT[r.credit_status as string], r.supplier_credit_ref), lines: ln(r.supplier_return_lines) } }),
  ]
  const stock: Record<string, Record<string, number>> = {}
  for (const l of levels) (stock[l.product_id] ??= {})[l.warehouse_id] = Number(l.quantity)
  const tab = sp.onglet ?? "a-traiter", todo = await loadTodo(db, locale, await hasPermission("catalogue.fusion"))
  return <OperationsClient key={`${tab}|${sp.nouveau ?? ""}|${sp.piece ?? ""}|${sp.depot ?? ""}`} todoCount={todo.length} todo={<TodoTable name="operations-a-traiter" rows={todo} empty="Rien à traiter : aucune opération en cours ni en attente de validation" />} initialDepot={whs.some(w => w.id === sp.depot && w.is_active && w.kind === "physical") ? sp.depot! : ""} tab={tab} openNew={sp.nouveau === "1"} initialProduct={products.some(p => p.id === sp.produit) ? sp.produit! : ""} piece={sp.piece ?? null}
    warehouses={labelDepots(whs.filter(w => w.is_active && w.kind === "physical")).map(w => ({ id: w.id, name: w.name }))} products={products} stock={stock} ops={ops} />
}
