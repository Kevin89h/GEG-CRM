"use client"

import { useMemo, useState } from "react"
import Link from "next/link"
import { useParams, useRouter } from "next/navigation"
import { Button } from "@/components/ui/Button"
import { Modal } from "@/components/ui/Modal"
import { StockTitle } from "@/components/stock/StockNav"
import { CountFilters, CountTable, Gap, countInput, matches, noteInput, type CountProduct } from "@/components/stock/CountTable"
import { stockOp } from "@/lib/stock-ops-client"

export interface AdjustProduct extends CountProduct { stock: Record<string, number> }
const PAGE = 100
const n = (v: number) => v.toLocaleString("fr", { maximumFractionDigits: 3 })

export default function AjustementClient({ depots, products, counting, waiting, initialDepot, initialProduct }: {
  depots: { id: string; name: string }[]; products: AdjustProduct[]; counting: Record<string, string>; waiting: Record<string, Record<string, string>>; initialDepot: string; initialProduct: string
}) {
  const router = useRouter()
  const { locale } = useParams() as { locale: string }
  const [depot, setDepot] = useState(initialDepot)   // chosen by the user, never for them (AR-17)
  const [next, setNext] = useState<string | null>(null)
  const [entries, setEntries] = useState<Record<string, { counted: string; justification: string }>>({})
  const [search, setSearch] = useState(initialProduct), [category, setCategory] = useState("")
  const [empty, setEmpty] = useState(!!initialProduct), [onlyGaps, setOnlyGaps] = useState(false)
  const [limit, setLimit] = useState(PAGE)
  const [notes, setNotes] = useState("")
  const [recap, setRecap] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null)

  const place = depots.find(d => d.id === depot)
  const rows = useMemo(() => products.map(p => ({ ...p, current: p.stock[depot] ?? 0 })), [products, depot])
  type Row = (typeof rows)[number]
  const gapOf = (r: Row) => { const v = entries[r.productId]?.counted; return v == null || v === "" ? null : Math.round((Number(v) - r.current) * 1000) / 1000 }
  const gaps = rows.filter(r => gapOf(r)), unjustified = gaps.filter(r => (entries[r.productId]?.justification ?? "").trim().length < 3), invalid = rows.some(r => Number(entries[r.productId]?.counted || 0) < 0)
  const list = rows.filter(r => (r.current !== 0 || empty || entries[r.productId]?.counted) && matches(r, search, category) && (!onlyGaps || !!gapOf(r)))
  const set = (id: string, patch: Partial<{ counted: string; justification: string }>) => { setError(null); setEntries(x => ({ ...x, [id]: { ...(x[id] ?? { counted: "", justification: "" }), ...patch } })) }
  const change = (id: string) => { if (Object.values(entries).some(e => e.counted)) setNext(id); else setDepot(id) }

  async function submit() {
    setBusy(true); setError(null)
    const r = await stockOp<{ session_id: string }>("ajustement.soumettre", { warehouse_id: depot, notes, lines: gaps.map(g => ({ product_id: g.productId, counted: entries[g.productId].counted, shown: g.current, justification: entries[g.productId].justification })) })
    setBusy(false); setRecap(false)
    if (!r.ok) { setError(r.error); return }
    router.push(`/${locale}/stock/inventaire?session=${r.data.session_id}`)
  }

  return (
    <div className="space-y-4">
      <StockTitle title="Ajuster le stock" subtitle="Saisissez la quantité réellement présente dans le dépôt, pas la différence. Le stock ne change qu'après la validation par un autre Admin." />
      <label className="block text-sm font-medium text-gray-700 max-w-sm">Dépôt
        <select aria-label="Dépôt" className="w-full mt-1 px-3 py-2 text-sm font-normal border border-gray-200 rounded-lg bg-white" value={depot} onChange={e => change(e.target.value)}>
          <option value="">Choisir un dépôt…</option>{depots.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}</select></label>

      {!depot ? <p className="bg-white rounded-xl border border-gray-200 px-5 py-10 text-center text-sm text-gray-500">Choisissez le dépôt à ajuster.</p>
        : counting[depot] ? <p className="text-sm text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-4 py-3">Un inventaire de {place?.name} est en cours : terminez-le ou annulez-le avant d&apos;ajuster. <Link className="font-medium text-blue-700 hover:underline" href={`/${locale}/stock/inventaire?session=${counting[depot]}`}>Ouvrir l&apos;inventaire</Link></p>
        : <>
          <CountFilters rows={rows.filter(r => r.current !== 0 || empty)} search={search} category={category} onSearch={v => { setSearch(v); setLimit(PAGE) }} onCategory={v => { setCategory(v); setLimit(PAGE) }}>
            <label className="flex items-center gap-1.5 text-sm text-gray-600"><input type="checkbox" checked={empty} onChange={e => setEmpty(e.target.checked)} /> Produits sans stock ici</label>
            <label className="flex items-center gap-1.5 text-sm text-gray-600"><input type="checkbox" checked={onlyGaps} onChange={e => setOnlyGaps(e.target.checked)} /> Écarts seulement</label>
          </CountFilters>
          <CountTable rows={list.slice(0, limit)} tone={r => gapOf(r) ? "bg-amber-50" : ""} empty={onlyGaps ? "Aucun écart saisi" : "Aucun produit : cochez « Produits sans stock ici » pour un produit trouvé en plus"} columns={[
            { label: "Stock actuel", right: true, cell: r => <span className="text-gray-700">{n(r.current)}</span> },
            { label: "Quantité constatée", right: true, cell: r => waiting[depot]?.[r.productId]
              ? <Link className="text-xs font-medium text-amber-800 hover:underline" href={`/${locale}/stock/inventaire?session=${waiting[depot][r.productId]}`}>Ajustement en attente</Link>
              : <input aria-label={`Quantité constatée, ${r.name}`} type="number" inputMode="decimal" min="0" step="any" className={countInput} value={entries[r.productId]?.counted ?? ""} onChange={e => set(r.productId, { counted: e.target.value })} /> },
            { label: "Écart", right: true, cell: r => <Gap value={gapOf(r)} /> },
            { label: "Justification", cell: r => gapOf(r) ? <input aria-label={`Justification, ${r.name}`} className={noteInput} placeholder="Obligatoire" value={entries[r.productId]?.justification ?? ""} onChange={e => set(r.productId, { justification: e.target.value })} /> : <span className="text-gray-400">-</span> },
          ]} />
          {list.length > limit && <button type="button" className="text-sm font-medium text-blue-700 hover:underline" onClick={() => setLimit(l => l + PAGE)}>Afficher plus ({n(list.length - limit)} produits)</button>}
          {error && <p role="alert" className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-4 py-2.5 whitespace-pre-line">{error}</p>}
          <div className="sticky bottom-0 z-10 flex flex-wrap items-center justify-between gap-2 bg-white border border-gray-200 rounded-xl shadow-sm pl-4 pr-20 py-3">
            <p className="text-sm text-gray-700"><strong>{gaps.length}</strong> écart(s){unjustified.length > 0 && <span className="text-amber-800">, {unjustified.length} sans justification</span>}{invalid && <span className="text-red-700">, une quantité est négative</span>}</p>
            <Button disabled={!gaps.length || unjustified.length > 0 || invalid} onClick={() => setRecap(true)}>Vérifier avant l&apos;envoi</Button>
          </div>
        </>}

      <Modal open={recap} onClose={() => setRecap(false)} title={`Récapitulatif - ${place?.name ?? ""}`} className="max-w-2xl">
        <div className="space-y-4 text-sm text-gray-700">
          <div className="max-h-72 overflow-auto"><table className="w-full"><thead className="text-xs text-gray-600"><tr><th className="text-left py-1.5">Produit</th><th className="text-right py-1.5 px-2">Stock actuel</th><th className="text-right py-1.5 px-2">Constaté</th><th className="text-right py-1.5 px-2">Écart</th></tr></thead>
            <tbody className="divide-y divide-gray-100">{gaps.map(r => <tr key={r.productId}><td className="py-1.5">{r.code} - {r.name}<span className="block text-xs text-gray-500">{entries[r.productId]?.justification}</span></td><td className="text-right px-2 tabular-nums">{n(r.current)}</td><td className="text-right px-2 tabular-nums">{n(Number(entries[r.productId]?.counted))}</td><td className="text-right px-2"><Gap value={gapOf(r)} /></td></tr>)}</tbody></table></div>
          <label className="block font-medium">Note (facultative)<input className="w-full mt-1 px-3 py-2 font-normal border border-gray-200 rounded-lg" value={notes} onChange={e => setNotes(e.target.value)} /></label>
          <p>L&apos;envoi ne change pas le stock. Un autre Admin ou un Super admin valide ou refuse, puis le mouvement et le PV sont créés automatiquement.</p>
          <div className="flex justify-end gap-2"><Button variant="secondary" onClick={() => setRecap(false)}>Revenir</Button><Button disabled={busy} onClick={submit}>{busy ? "Envoi…" : "Envoyer pour validation"}</Button></div>
        </div>
      </Modal>
      <Modal open={next !== null} onClose={() => setNext(null)} title="Changer de dépôt ?">
        <p className="text-sm text-gray-700">Un ajustement se fait dépôt par dépôt. Les quantités saisies pour {place?.name} seront effacées.</p>
        <div className="flex justify-end gap-2 mt-5"><Button variant="secondary" onClick={() => setNext(null)}>Rester sur ce dépôt</Button><Button onClick={() => { setDepot(next ?? ""); setEntries({}); setError(null); setNext(null) }}>Changer de dépôt</Button></div>
      </Modal>
    </div>
  )
}
