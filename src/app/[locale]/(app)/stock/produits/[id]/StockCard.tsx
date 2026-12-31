"use client"

import { useMemo, useState } from "react"
import { DataTable } from "@/components/ui/DataTable"
import { registryColumns } from "@/components/stock/registry-columns"
import type { RegistryRow } from "@/lib/stock-registry"
import type { AvailabilityDetail } from "@/lib/stock-availability"

/** Stock card of one product (STK-11): the register of moves, with an opening stock, a running balance and a closing stock. */
export default function StockCard({ rows, warehouses, availability, locale, currency, seeValue, initialDepot }: {
  rows: RegistryRow[]; warehouses: { id: string; name: string; kind: string }[]; availability: AvailabilityDetail; locale: string; currency: string; seeValue: boolean; initialDepot: string
}) {
  const [depot, setDepot] = useState(warehouses.some(w => w.id === initialDepot) ? initialDepot : "")
  const [from, setFrom] = useState(""), [to, setTo] = useState("")
  const name = warehouses.find(w => w.id === depot)?.name
  const card = useMemo(() => {
    const local = (at: string) => { const d = new Date(at); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}` }
    const scope = rows.filter(r => depot ? r.depotId === depot : r.depotKind === "physical")
    const balance = new Map<string, number>()
    let run = 0, opening = 0
    const inPeriod: RegistryRow[] = []
    for (const r of scope) {
      const day = local(r.at)
      if (to && day > to) break
      run = Math.round((run + (r.entree ?? 0) - (r.sortie ?? 0)) * 1e6) / 1e6
      balance.set(r.id, run)
      if (from && day < from) opening = run; else inPeriod.push(r)
    }
    const sum = (k: "entree" | "sortie") => inPeriod.reduce((s, r) => s + (r[k] ?? 0), 0)
    return { list: inPeriod, balance, opening, entries: sum("entree"), exits: sum("sortie"), closing: run, unknown: inPeriod.filter(r => r.inconnu != null) }
  }, [rows, depot, from, to])
  const real = depot ? availability.depots.find(d => d.id === depot)?.quantity ?? 0 : availability.totals.physique
  const columns = useMemo(() => registryColumns({ locale, currency, seeValue, card: { balance: "Stock après mouvement", valueOf: r => card.balance.get(r.id) ?? 0 } }), [locale, currency, seeValue, card])
  const box = "flex-1 min-w-[130px] px-4 py-2.5 rounded-lg border border-gray-200 bg-white"
  const field = "px-2.5 py-1.5 text-sm border border-gray-200 rounded-lg bg-white"
  const n = (v: number) => v.toLocaleString("fr", { maximumFractionDigits: 3 })
  // nothing ever moved and nothing in stock: one sentence, no empty table
  if (!rows.length && availability.depots.every(d => !d.quantity)) return <p className="bg-white rounded-xl border border-gray-200 px-4 py-3 text-sm text-gray-500" data-testid="fiche-stock">Aucun mouvement de stock pour ce produit.</p>
  return (
    <div className="space-y-4" data-testid="fiche-stock">
      <div className="flex flex-wrap items-end gap-3 text-xs text-gray-600">
        <label>Dépôt<select className={`${field} block mt-1`} value={depot} onChange={e => setDepot(e.target.value)}><option value="">Tous les dépôts</option>{warehouses.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</select></label>
        <label>Du<input type="date" className={`${field} block mt-1`} value={from} onChange={e => setFrom(e.target.value)} /></label>
        <label>Au<input type="date" className={`${field} block mt-1`} value={to} onChange={e => setTo(e.target.value)} /></label>
        {(depot || from || to) && <button type="button" className="pb-2 text-blue-700 hover:underline" onClick={() => { setDepot(""); setFrom(""); setTo("") }}>Réinitialiser</button>}
        <span className="pb-2 text-gray-500">{from || to ? "Période choisie" : "Tout l'historique"}, {name ?? "tous les dépôts"}</span>
      </div>
      <div className="flex flex-wrap gap-3">
        {([["Stock initial", card.opening], ["Entrées de la période", card.entries], ["Sorties de la période", card.exits], ["Stock final", card.closing]] as const).map(([l, v]) => (
          <div key={l} className={box}><p className="text-xs text-gray-500">{l}</p><p className="text-lg font-bold tabular-nums text-gray-900" data-testid={`fiche-${l}`}>{n(v)}</p></div>))}
      </div>
      {!to && Math.abs(card.closing - real) > 1e-6 && <p className="text-sm text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-4 py-2.5">Le stock enregistré est de {n(real)}, alors que les mouvements en expliquent {n(card.closing)}. L&apos;écart de {n(real - card.closing)} vient de l&apos;historique et se règle par un inventaire.</p>}
      {card.unknown.length > 0 && <p className="text-sm text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-4 py-2.5">{card.unknown.length} ancien(s) ajustement(s) sans sens enregistré, pour {n(card.unknown.reduce((s, r) => s + (r.inconnu ?? 0), 0))} unité(s). Ils restent visibles mais ne comptent ni en entrée, ni en sortie, ni dans le coût moyen, tant que leur sens n&apos;est pas prouvé.</p>}
      <DataTable name={`fiche-de-stock-${rows[0]?.code ?? "produit"}`} rows={card.list} rowKey={r => r.id} columns={columns} initialSort={{ key: "at", dir: "desc" }} empty="Aucun mouvement sur cette période" searchPlaceholder="Référence, tiers…" />
    </div>
  )
}
