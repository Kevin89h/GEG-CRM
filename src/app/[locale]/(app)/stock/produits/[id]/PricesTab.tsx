"use client"

import { useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { Button } from "@/components/ui/Button"
import { DataTable, dateFr } from "@/components/ui/DataTable"
import { InfoTip } from "@/components/ui/InfoTip"
import { usePerms } from "@/components/PermissionsProvider"
import { stockOp } from "@/lib/stock-ops-client"
import { formatCurrency } from "@/lib/utils"
import type { LastPurchase } from "@/lib/stock-prices"

export interface CostLine { at: string; reference: string | null; href: string | null; type: string | null; reception: boolean; depot: string | null; quantity: number; unitCost: number | null; provisional: boolean; qtyAfter: number | null; cumpAfter: number | null; note: string | null }
/** none: nothing in stock anywhere, so the value is 0 even when no average cost exists yet */
export interface Valuation { none: boolean; quantity: number; valued: number; cump: number | null; history: CostLine[] }
const card = "bg-white rounded-xl border border-gray-200 px-4 py-3"
function Line({ label, tip, sub, strong, testId, children }: { label: string; tip?: string; sub?: React.ReactNode; strong?: boolean; testId?: string; children: React.ReactNode }) {
  return <div className="flex items-baseline justify-between gap-4 py-1.5"><dt className="text-sm text-gray-600">{label}{tip && <InfoTip text={tip} />}</dt>
    <dd className="text-right"><span className={`font-semibold tabular-nums ${strong ? "text-base text-blue-700" : "text-sm text-gray-900"}`} data-testid={testId}>{children}</span>{sub && <span className="block text-xs text-gray-500">{sub}</span>}</dd></div>
}
const input = "px-3 py-2 text-sm border border-gray-200 rounded-lg"

/** Indicative prices typed on the sheet, kept apart from the real figures: last order, last landed cost, average cost. */
export default function PricesTab({ productId, locale, currency, seeBuy, last, valuation, sell, sellCurrency, buy, buyCurrency }: {
  productId: string; locale: string; currency: string; seeBuy: boolean; last: LastPurchase | null; valuation: Valuation | null; sell: number | null; sellCurrency: string; buy: number | null; buyCurrency: string
}) {
  const router = useRouter()
  const { can } = usePerms()
  const v = valuation
  const lastCost = v ? [...v.history].reverse().find(h => h.reception && h.unitCost != null) : null
  const [price, setPrice] = useState(sell != null && sellCurrency === currency ? String(sell) : "")
  const [cost, setCost] = useState(""), [note, setNote] = useState("")
  const [ask, setAsk] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null)
  const p = Number(price), margin = v?.cump != null && p > 0 ? p - v.cump : null
  const pct = (x: number) => `${x.toLocaleString("fr", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} %`
  async function initialise() {
    setBusy(true); setError(null)
    const r = await stockOp("cump.initialiser", { product_id: productId, unit_cost: cost, note })
    setBusy(false)
    if (!r.ok) { setError(r.error); return }
    setAsk(false); setCost(""); setNote(""); router.refresh()
  }
  const missing = v ? v.quantity - v.valued : 0
  return (
    <div className="space-y-4">
      <div className="grid md:grid-cols-2 gap-4 items-start">
        <section className={card} data-testid="bloc-prix">
          <h3 className="font-semibold text-gray-900">Prix HT<InfoTip text="La TVA se décide sur chaque document, selon la société et l'opération. La fiche produit n'impose aucun taux." /></h3>
          <dl className="divide-y divide-gray-100">
            {seeBuy && <Line label="Prix d'achat indicatif" testId="prix-achat" tip="Saisi sur la fiche. Sans effet sur le coût réel.">{buy == null ? "Non renseigné" : formatCurrency(buy, buyCurrency)}</Line>}
            {seeBuy && <Line label="Dernier prix d'achat" tip="Prix de la dernière commande validée, hors frais annexes." sub={last && <><Link className="text-blue-700 hover:underline" href={`/${locale}/achats/${last.orderId}`}>{last.order}</Link>, {dateFr(last.date)}</>}>{last ? formatCurrency(last.price, last.currency) : "Aucun achat"}</Line>}
            <Line label="Prix de vente indicatif" testId="prix-vente-indicatif" tip="Le prix réel est celui du devis ou de la facture.">{sell == null ? "Non renseigné" : formatCurrency(sell, sellCurrency)}</Line>
          </dl>
        </section>
        {v && <section className={card} data-testid="bloc-valorisation">
          <h3 className="font-semibold text-gray-900">Valorisation du stock</h3>
          <dl className="divide-y divide-gray-100">
            <Line label="Dernier coût de réception" tip="Frais annexes compris." sub={lastCost && <>{lastCost.reference && (lastCost.href ? <Link className="text-blue-700 hover:underline" href={lastCost.href}>{lastCost.reference}</Link> : lastCost.reference)}{lastCost.provisional ? `${lastCost.reference ? ", " : ""}provisoire` : ""}</>}>{lastCost ? formatCurrency(lastCost.unitCost!, currency) : "Non valorisé"}</Line>
            <Line label="Coût moyen pondéré (CUMP)" testId="cump" strong tip="Toute la société, tous dépôts confondus.">{v.cump == null ? "Non valorisé" : formatCurrency(v.cump, currency)}</Line>
            <Line label="Valeur du stock" testId="valeur" strong tip="Toutes les unités de la société, marchandises isolées comprises." sub={v.none ? "Aucun stock" : `${v.valued.toLocaleString("fr")} unité(s) × coût moyen${missing > 0 ? `, ${missing.toLocaleString("fr")} non valorisée(s)` : ""}`}>{v.none ? formatCurrency(0, currency) : v.cump == null ? "Non valorisé" : formatCurrency(v.cump * v.valued, currency)}</Line>
          </dl>
        </section>}
      </div>

      {v && missing > 0 && (
        <section className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm">
          <h3 className="font-semibold text-amber-900">{missing.toLocaleString("fr")} unité(s) sans coût justifié</h3>
          {can("stock.valeur_corriger") ? <>
            <p className="text-amber-900">Saisissez la valeur initiale avec sa justification (facture, liste de colisage). Rien n&apos;est estimé à votre place.</p>
            <div className="flex flex-wrap gap-2 mt-2">
              <input aria-label="Coût unitaire" type="number" min="0" step="any" placeholder={`Coût unitaire (${currency})`} className={`${input} w-48`} value={cost} onChange={e => { setCost(e.target.value); setAsk(false) }} />
              <input aria-label="Justification" placeholder="Justification" className={`${input} flex-1 min-w-[220px]`} value={note} onChange={e => setNote(e.target.value)} />
              {!ask ? <Button disabled={!cost || !note.trim()} onClick={() => setAsk(true)}>Valoriser</Button>
                : <><span className="self-center text-amber-900">Confirmer {formatCurrency(Number(cost), currency)} par unité ?</span><Button disabled={busy} onClick={initialise}>Confirmer</Button><Button variant="secondary" onClick={() => setAsk(false)}>Revenir</Button></>}
            </div>
            {error && <p role="alert" className="text-red-700 mt-2">{error}</p>}
          </> : <p className="text-amber-900">La valorisation initiale est validée par un Admin.</p>}
        </section>
      )}

      {v && (
        <section className={card}>
          <div className="flex flex-wrap items-end gap-x-6 gap-y-2 text-sm">
            <h3 className="w-full font-semibold text-gray-900">Simulation de marge<InfoTip text="Indicative, hors taxes, au coût moyen actuel. La marge réelle dépend du prix de chaque vente et du coût moyen au moment de la livraison." /></h3>
            <label className="text-xs text-gray-600">Prix de vente HT envisagé ({currency})<input type="number" min="0" step="any" className={`${input} block mt-1 w-48`} value={price} onChange={e => setPrice(e.target.value)} /></label>
            {v.cump == null ? <p className="pb-2 text-amber-700">Impossible sans coût moyen.</p> : margin == null ? <p className="pb-2 text-gray-500">Saisissez un prix.</p> : <>
              <div><p className="text-xs text-gray-500">Marge par unité</p><p className="text-lg font-bold" data-testid="marge">{formatCurrency(margin, currency)}</p></div>
              <div><p className="text-xs text-gray-500">Taux de marge (sur le coût)</p><p className="text-lg font-bold" data-testid="taux-marge">{v.cump > 0 ? pct(margin / v.cump * 100) : "-"}</p></div>
              <div><p className="text-xs text-gray-500">Taux de marque (sur le prix)</p><p className="text-lg font-bold" data-testid="taux-marque">{pct(margin / p * 100)}</p></div></>}
          </div>
        </section>
      )}

      {v && (
        <section>
          <h3 className="font-semibold text-gray-900 mb-2">Historique du CUMP</h3>
          {!v.history.length ? <p className={`${card} text-sm text-gray-500`}>Aucune entrée valorisée pour ce produit.</p> : <DataTable name="historique-cout-moyen" rows={v.history.map((h, i) => ({ ...h, i }))} rowKey={h => String(h.i)} pageSize={20} empty="Aucune entrée valorisée" initialSort={{ key: "at", dir: "desc" }} columns={[
            { key: "reference", label: "Référence", value: h => h.reference ?? h.note, render: h => h.reference && h.href ? <Link className="font-medium text-blue-700 hover:underline" href={h.href}>{h.reference}</Link> : h.reference ?? <span className="text-gray-600">{h.note ?? "-"}</span> },
            { key: "at", label: "Date", type: "date", value: h => h.at },
            { key: "type", label: "Type", type: "list", value: h => h.type ?? "Valorisation" },
            { key: "depot", label: "Dépôt", type: "list", value: h => h.depot },
            { key: "quantity", label: "Quantité", type: "number", value: h => h.quantity },
            { key: "unitCost", label: `Coût unitaire (${currency})`, type: "number", value: h => h.unitCost == null ? null : Math.round(h.unitCost * 100) / 100 },
            { key: "cumpAfter", label: `CUMP après (${currency})`, type: "number", value: h => h.cumpAfter == null ? null : Math.round(h.cumpAfter * 100) / 100 },
            { key: "qtyAfter", label: "Stock après", type: "number", value: h => h.qtyAfter },
            { key: "state", label: "Coût", type: "list", value: h => h.provisional ? "Provisoire" : "Définitif" },
          ]} />}
        </section>
      )}
    </div>
  )
}
