// Everything the stock teams still have to do, are doing or are waiting to see validated, from the first one (server
// only). Read by the tab « À traiter » of the operations and by the sheet of a depot. No quantity: a count stays blind.
import { fetchAll } from "@/lib/fetch-all"
import { depotLabel } from "@/lib/depots"

export interface TodoRow { id: string; type: string; number: string | null; depotIds: string[]; depot: string; step: string; waiting: boolean; at: string; by: string; href: string }

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function loadTodo(db: any, locale: string, merges = false): Promise<TodoRow[]> {
  type Row = Record<string, string | null>
  const open = (table: string, cols: string, statuses: string[]) => fetchAll<Row>(() => db.from(table).select(`id, status, created_by, created_at, ${cols}`).in("status", statuses).order("created_at").order("id"))
  const [whs, { data: profiles }, tr, co, sc, rc, rf, ex, inv, fu] = await Promise.all([
    fetchAll<{ id: string; name: string; kind: string }>(() => db.from("warehouses").select("id, name, kind").order("id")),
    db.schema("public").from("profiles").select("id, full_name, email"),
    open("stock_transfers", "number, from_warehouse_id, to_warehouse_id", ["draft", "in_transit", "partially_received", "gap_pending"]),
    open("internal_consumptions", "number, warehouse_id", ["brouillon"]), open("stock_scraps", "number, warehouse_id", ["brouillon"]),
    open("customer_returns", "number, warehouse_id", ["brouillon"]), open("supplier_returns", "number, warehouse_id", ["brouillon"]),
    open("stock_exceptional_moves", "number, warehouse_id", ["brouillon"]), open("inventory_sessions", "number, kind, warehouse_id", ["comptage", "a_valider"]),
    merges ? open("product_merge_requests", "number", ["a_valider"]) : [],   // seen by those who can validate it
  ])
  const wh = new Map(whs.map(w => [w.id, depotLabel(w.name, w.kind)]))
  const who = new Map(((profiles ?? []) as { id: string; full_name: string | null; email: string | null }[]).map(p => [p.id, p.full_name || (p.email ?? "").split("@")[0]]))
  const row = (r: Row, type: string, step: string, waiting: boolean, href: string): TodoRow => {
    const ids = [r.warehouse_id ?? r.from_warehouse_id, r.to_warehouse_id].filter(Boolean) as string[]
    return { id: r.id!, type, number: r.number ?? null, depotIds: ids, depot: ids.map(i => wh.get(i) ?? "-").join(" vers "), step, waiting, at: r.created_at!, by: who.get(r.created_by ?? "") ?? "-", href: `/${locale}/${href}` }
  }
  const op = (tab: string, r: Row) => `stock/operations?onglet=${tab}&piece=${r.id}`
  const TR: Record<string, [string, boolean]> = { draft: ["À expédier", false], in_transit: ["En transit, à réceptionner", false], partially_received: ["Reçu en partie, à terminer", false], gap_pending: ["Écart à valider par un Admin", true] }
  return [
    ...tr.map(r => row(r, "Transfert", ...TR[r.status!], op("transferts", r))),
    ...co.map(r => row(r, "Consommation interne", "Brouillon à valider", false, op("consommations", r))),
    ...sc.map(r => row(r, "Casse, perte ou rebut", "À valider par un Admin", true, op("rebut", r))),
    ...rc.map(r => row(r, "Retour client", "À valider par un Admin", true, op("retours_client", r))),
    ...rf.map(r => row(r, "Retour fournisseur", "À valider par un Admin", true, op("retours_fournisseur", r))),
    ...ex.map(r => row(r, "Mouvement exceptionnel", "À valider par un Admin", true, op("exceptionnels", r))),
    ...inv.map(r => r.kind === "ajustement" ? row(r, "Ajustement de stock", "À valider par un autre Admin", true, `stock/inventaire?session=${r.id}`)
      : row(r, "Inventaire", r.status === "comptage" ? "Comptage à terminer" : "Écarts à contrôler, puis à valider par un Admin", r.status === "a_valider", `stock/inventaire?session=${r.id}`)),
    ...fu.map(r => ({ ...row(r, "Fusion de fiches", "À valider par un autre Admin", true, "stock/produits/fusion"), depot: "Tous les dépôts" })),
  ].sort((a, b) => a.at.localeCompare(b.at))
}
