"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { BookOpen, Gauge, Coins } from "lucide-react"
import { Button } from "@/components/ui/Button"
import { usePerms } from "@/components/PermissionsProvider"
import { stockOp } from "@/lib/stock-ops-client"
import { formatDate } from "@/lib/utils"

// Chantier stock (03/12/2026) on the product fiche: AR-14 minimum threshold, STK-11 stock card (quantities only),
// AR-6 weighted average cost (CUMP) — the value block is only sent by the server to holders of "stock.valeur" (AR-16).
interface Props {
  productId: string
  warehouses: { id: string; name: string }[]
  minStock: number | null
  minStockAlert: boolean
  valuation: { quantity: number; quantityValued: number; unitCost: number | null; currency: string } | null
}
type CardRow = { at: string | null; piece: string | null; libelle: string | null; entree: number | null; sortie: number | null; solde: number | null; move_id: string | null; sens_inconnu?: number | null }

export default function StockChantierPanel({ productId, warehouses, minStock, minStockAlert, valuation }: Props) {
  const router = useRouter()
  const { can } = usePerms()
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const [seuil, setSeuil] = useState(minStock == null ? "" : String(minStock))
  const [alert, setAlert] = useState(minStockAlert)

  const [wh, setWh] = useState(warehouses[0]?.id ?? "")
  const [from, setFrom] = useState("")
  const [to, setTo] = useState("")
  const [rows, setRows] = useState<CardRow[] | null>(null)

  const [cost, setCost] = useState("")
  const [note, setNote] = useState("")

  async function run(action: string, data: Record<string, unknown>) {
    setBusy(true); setError(null)
    const r = await stockOp(action, data)
    setBusy(false)
    if (!r.ok) { setError(r.error); return null }
    return r.data
  }

  return (
    <div className="max-w-6xl mx-auto mt-6 grid md:grid-cols-3 gap-4">
      {error && <p className="md:col-span-3 text-sm text-red-600">{error}</p>}

      <div className="bg-white rounded-xl border border-gray-100 shadow-sm p-4 space-y-3">
        <h3 className="font-semibold text-gray-800 flex items-center gap-2"><Gauge className="w-4 h-4" /> Seuil minimum</h3>
        <p className="text-xs text-gray-500">Vide = seuil par défaut de 20. Alerte quotidienne si le stock physique passe sous le seuil.</p>
        {can("stock.seuils") ? <>
          <input type="number" min="0" step="any" className="w-full px-3 py-2 text-sm border border-gray-200 rounded-lg" placeholder="20 (par défaut)" value={seuil} onChange={e => setSeuil(e.target.value)} />
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={alert} onChange={e => setAlert(e.target.checked)} /> Alerter</label>
          <Button size="sm" disabled={busy} onClick={async () => { if (await run("seuil.modifier", { product_id: productId, min_stock: seuil, alert })) router.refresh() }}>Enregistrer</Button>
        </> : <p className="text-sm">{minStock ?? 20}{minStockAlert ? "" : " (alerte désactivée)"}</p>}
      </div>

      {valuation && (
        <div className="bg-white rounded-xl border border-gray-100 shadow-sm p-4 space-y-2 md:col-span-2">
          <h3 className="font-semibold text-gray-800 flex items-center gap-2"><Coins className="w-4 h-4" /> Valorisation (CUMP)</h3>
          <div className="grid grid-cols-3 gap-3 text-sm">
            <div><p className="text-gray-500 text-xs">Coût unitaire moyen</p><p className="font-medium">{valuation.unitCost == null ? "Non valorisé" : `${valuation.unitCost.toLocaleString("fr", { maximumFractionDigits: 2 })} ${valuation.currency}`}</p></div>
            <div><p className="text-gray-500 text-xs">Quantité détenue</p><p className="font-medium">{valuation.quantity}</p></div>
            <div><p className="text-gray-500 text-xs">dont valorisée</p><p className={`font-medium ${valuation.quantityValued < valuation.quantity ? "text-amber-700" : ""}`}>{valuation.quantityValued}</p></div>
          </div>
          {valuation.quantityValued < valuation.quantity && (
            can("stock.valeur_corriger") ? (
              <div className="flex flex-wrap gap-2 items-end pt-2 border-t border-gray-100">
                <p className="w-full text-xs text-gray-500">Stock repris sans coût justifié : saisissez la valeur initiale (en {valuation.currency}) avec sa justification (facture, liste de colisage…). Aucune valeur n&apos;est inventée.</p>
                <input type="number" min="0" step="any" className="w-36 px-3 py-2 text-sm border border-gray-200 rounded-lg" placeholder="Coût unitaire" value={cost} onChange={e => setCost(e.target.value)} />
                <input className="flex-1 px-3 py-2 text-sm border border-gray-200 rounded-lg" placeholder="Justification" value={note} onChange={e => setNote(e.target.value)} />
                <Button size="sm" disabled={busy || !cost || !note.trim()} onClick={async () => {
                  if (!window.confirm("Valider cette valorisation initiale ? Elle sera tracée dans l'historique des coûts.")) return
                  if (await run("cump.initialiser", { product_id: productId, unit_cost: cost, note })) router.refresh()
                }}>Valider la valorisation</Button>
              </div>
            ) : <p className="text-xs text-amber-700">Valorisation initiale à valider par un Admin.</p>
          )}
        </div>
      )}

      <div className="bg-white rounded-xl border border-gray-100 shadow-sm p-4 space-y-3 md:col-span-3">
        <h3 className="font-semibold text-gray-800 flex items-center gap-2"><BookOpen className="w-4 h-4" /> Fiche de stock</h3>
        <div className="flex flex-wrap gap-2 items-end text-sm">
          <select className="px-3 py-2 border border-gray-200 rounded-lg" value={wh} onChange={e => setWh(e.target.value)}>
            {warehouses.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}
          </select>
          <label className="text-xs text-gray-500">Du <input type="date" className="ml-1 px-2 py-1.5 border border-gray-200 rounded-lg text-sm" value={from} onChange={e => setFrom(e.target.value)} /></label>
          <label className="text-xs text-gray-500">au <input type="date" className="ml-1 px-2 py-1.5 border border-gray-200 rounded-lg text-sm" value={to} onChange={e => setTo(e.target.value)} /></label>
          <Button size="sm" variant="secondary" disabled={busy || !wh} onClick={async () => {
            const d = await run("fiche.stock", { product_id: productId, warehouse_id: wh, from, to })
            if (d) setRows((d.rows ?? []) as CardRow[])
          }}>Afficher</Button>
          <span className="text-xs text-gray-400">Sans dates : tout l&apos;historique du dépôt.</span>
        </div>
        {rows && rows.some(r => r.sens_inconnu) && (
          <p className="text-xs p-2 rounded-lg bg-amber-50 text-amber-800">
            {rows.filter(r => r.sens_inconnu).length} ancien(s) ajustement(s) sans sens enregistré ({rows.reduce((s, r) => s + Number(r.sens_inconnu ?? 0), 0)} au total) :
            ni entrée ni sortie, non comptés dans le solde. À régulariser avec les équipes (D-B).
          </p>
        )}
        {rows && (
          <div className="overflow-x-auto max-h-[480px]">
            <table className="w-full text-sm">
              <thead className="bg-gray-50 text-gray-500 text-xs uppercase sticky top-0"><tr>
                <th className="text-left px-3 py-2">Date</th><th className="text-left px-3 py-2">Pièce</th><th className="text-left px-3 py-2">Libellé</th>
                <th className="text-right px-3 py-2">Entrée</th><th className="text-right px-3 py-2">Sortie</th><th className="text-right px-3 py-2">Solde</th><th className="text-right px-3 py-2" title="Ancien ajustement sans sens enregistré : non compté">Sens inconnu</th>
              </tr></thead>
              <tbody className="divide-y divide-gray-50">
                {rows.length === 0 && <tr><td colSpan={7} className="px-3 py-4 text-center text-gray-400">Aucun mouvement</td></tr>}
                {rows.map((r, i) => (
                  <tr key={r.move_id ?? `o${i}`} className={r.move_id ? "" : "bg-gray-50 font-medium"}>
                    <td className="px-3 py-1.5">{r.at ? formatDate(r.at) : ""}</td><td className="px-3 py-1.5">{r.piece}</td><td className="px-3 py-1.5 text-gray-600">{r.libelle}</td>
                    <td className="px-3 py-1.5 text-right text-emerald-700">{r.entree ?? ""}</td><td className="px-3 py-1.5 text-right text-red-600">{r.sortie ?? ""}</td>
                    <td className="px-3 py-1.5 text-right">{r.solde}</td>
                    <td className="px-3 py-1.5 text-right text-amber-700">{r.sens_inconnu ?? ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}
