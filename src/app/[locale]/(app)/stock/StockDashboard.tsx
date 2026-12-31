"use client"

import { InfoTip } from "@/components/ui/InfoTip"
import { useMemo, useState } from "react"
import Link from "next/link"
import { AlertTriangle } from "lucide-react"
import { DataTable, type Column } from "@/components/ui/DataTable"
import { StockTitle } from "@/components/stock/StockNav"
import { AvailabilityCards, AvailabilityModal } from "@/components/stock/Availability"
import type { Availability } from "@/lib/stock-availability"

export interface StockRow {
  id: string; code: string | null; name: string; brand: string | null; packaging: string | null; category: string | null; active: boolean
  a: Availability; depots: Record<string, number>; threshold: number | null; thresholdState: string
  /** Sent to holders of "stock.valeur" only */
  value?: number | null; unvalued?: number
}
type D = { id: string; name: string }

export default function StockDashboard({ locale, company, currency, seeValue, rows, depots, isolated, alertsOnly, initialDepot }: {
  locale: string; company: string; currency: string; seeValue: boolean; rows: StockRow[]; depots: D[]; isolated: D[]; alertsOnly: boolean; initialDepot: string
}) {
  const [depot, setDepot] = useState(depots.some(d => d.id === initialDepot) ? initialDepot : "")
  const [all, setAll] = useState(false)
  const [detail, setDetail] = useState<{ id: string; label: string } | null>(null)
  const place = depots.find(d => d.id === depot)
  const low = rows.filter(r => r.threshold != null)
  const shown = useMemo(() => all || alertsOnly ? rows : rows.filter(r => (depot ? r.depots[depot] : r.a.physique || r.a.reserve || r.a.achats || r.a.transit || r.a.isole)), [rows, all, depot, alertsOnly])

  const columns = useMemo<Column<StockRow>[]>(() => {
    const open = (r: StockRow) => setDetail({ id: r.id, label: [r.code, r.name].filter(Boolean).join(" - ") })
    const num = (key: keyof Availability, label: string, hint: string): Column<StockRow> => ({
      key, label, hint, type: "number", total: true, value: r => r.a[key],
      render: r => <button type="button" title="Voir le détail du calcul" onClick={() => open(r)} className={`tabular-nums hover:underline ${r.a[key] < 0 ? "text-red-600 font-semibold" : r.a[key] ? "text-blue-700" : "text-gray-400"}`}>{r.a[key].toLocaleString("fr")}</button>,
    })
    const href = (r: StockRow) => `/${locale}/stock/produits/${r.id}?onglet=stock${depot ? `&depot=${depot}` : ""}`
    return [
      { key: "code", label: "Code", value: r => r.code, render: r => <Link className="font-medium text-blue-700 hover:underline whitespace-nowrap" href={href(r)}>{r.code ?? "Sans code"}</Link> },
      { key: "name", label: "Produit", className: "min-w-[170px]", value: r => r.name, render: r => <Link className="hover:text-blue-700 hover:underline" href={href(r)}>{r.name}{!r.active && <span className="text-xs text-gray-500"> (fiche inactive)</span>}</Link> },
      { key: "packaging", label: "Conditionnement", type: "list", value: r => r.packaging },
      { key: "category", label: "Catégorie", type: "list", value: r => r.category },
      ...(place ? [
        { key: "depot", label: `Physique, ${place.name}`, type: "number" as const, total: true, value: (r: StockRow) => r.depots[place.id] ?? 0 },
        { key: "societe", label: "Physique, tous les dépôts", type: "number" as const, total: true, value: (r: StockRow) => r.a.physique },
      ] : [
        num("physique", "Physique", "Présent dans les dépôts actifs"), num("reserve", "Réservé", "Ventes engagées non livrées"), num("immediat", "Disponible", "Physique moins réservé"),
        num("achats", "À recevoir", "Commandes fournisseurs validées, reste à recevoir"), num("transit", "En transit", "Parti d'un dépôt, pas encore arrivé dans l'autre"),
        num("commerciale", "Disponible à terme", "Physique + transit + achats à recevoir - réservé"),
        ...(rows.some(r => r.a.isole) ? [num("isole", "Isolé", "Marchandise endommagée mise à part, hors physique")] : []),
      ]),
      { key: "threshold", label: "Seuil", type: "list", hint: "Seuil minimum du produit (20 par défaut)", value: r => r.thresholdState,
        render: r => r.threshold != null ? <span className="text-amber-700 font-medium whitespace-nowrap" title={`Stock physique de ${r.a.physique}, seuil ${r.threshold}`}>Atteint ({r.threshold})</span> : <span className="text-gray-400 whitespace-nowrap">{r.thresholdState.replace(" du seuil", "")}</span> },
      ...(seeValue && !place ? [{ key: "value", label: `Valeur (${currency})`, type: "number" as const, total: true, hint: "Quantité valorisée × coût moyen (CUMP)", value: (r: StockRow) => r.value == null ? null : Math.round(r.value),
        render: (r: StockRow) => r.a.physique + r.a.isole <= 0 ? <span className="text-gray-300">-</span> : r.value == null ? <span className="text-amber-700">Non valorisé</span>
          : <span title={r.unvalued ? `${r.unvalued} unité(s) sans coût justifié, non comptées` : undefined}>{Math.round(r.value).toLocaleString("fr")}{r.unvalued ? " *" : ""}</span> }] : []),
    ]
  }, [place, depot, locale, currency, seeValue, rows])

  return (
    <div className="space-y-4">
      <StockTitle title="Stock" subtitle={`${company} · ${place ? place.name : "tous les dépôts"}`} />
      {low.length > 0 && !alertsOnly && (
        <Link href={`/${locale}/stock?alertes=seuil`} className="flex items-center gap-2 px-4 py-2.5 text-sm rounded-lg bg-amber-50 border border-amber-200 text-amber-900 hover:bg-amber-100">
          <AlertTriangle className="w-4 h-4" /> {low.length} produit{low.length > 1 ? "s ont" : " a"} atteint le seuil minimum. Voir la liste
        </Link>
      )}
      {alertsOnly && <Link href={`/${locale}/stock`} className="text-sm text-blue-700 hover:underline">Tout le stock</Link>}
      <DataTable key={`${depot}${alertsOnly}`} name={alertsOnly ? "stock-sous-seuil" : place ? `stock-${place.name}` : "stock"} rows={shown} rowKey={r => r.id} columns={columns} pageSize={50} empty="Aucun produit en stock ici" searchPlaceholder="Code, produit, catégorie…"
        initialSort={{ key: "code", dir: "desc" }} initialFilters={alertsOnly ? { threshold: { list: ["Seuil atteint"] } } : {}}
        summary={list => {
          if (place) return <p className="text-sm text-gray-600 bg-blue-50 border border-blue-100 rounded-lg px-4 py-2.5">{place.name} : <strong>{list.reduce((s, r) => s + (r.depots[place.id] ?? 0), 0).toLocaleString("fr")}</strong> unités présentes.<InfoTip text="Les réservations et les achats à recevoir ne sont rattachés à aucun dépôt : ils se lisent sur « Tous les dépôts »." /></p>
          const sum = (k: keyof Availability) => list.reduce((s, r) => s + r.a[k], 0)
          const valued = list.filter(r => r.a.physique + r.a.isole > 0), missing = valued.filter(r => r.value == null || r.unvalued).length
          return <AvailabilityCards values={{ physique: sum("physique"), isole: sum("isole"), transit: sum("transit"), achats: sum("achats"), reserve: sum("reserve"), immediat: sum("immediat"), commerciale: sum("commerciale") }}
            extra={seeValue ? { label: "Valeur du stock", value: `${Math.round(list.reduce((s, r) => s + (r.value ?? 0), 0)).toLocaleString("fr")} ${currency}`, hint: missing ? `${missing} produit(s) non ou partiellement valorisé(s)` : "Au coût moyen (CUMP)" } : undefined}
            note={`Totaux des ${list.length.toLocaleString("fr")} produits affichés par les filtres, en unités. Cliquez sur une quantité du tableau pour voir le détail du calcul.`} />
        }}
        toolbar={<>
          <select aria-label="Dépôt" value={depot} onChange={e => setDepot(e.target.value)} className="px-3 py-1.5 text-sm border border-gray-200 rounded-lg bg-white">
            <option value="">Tous les dépôts</option>{depots.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
          {!alertsOnly && <label className="flex items-center gap-1.5 text-sm text-gray-600"><input type="checkbox" checked={all} onChange={e => setAll(e.target.checked)} /> Afficher aussi les produits sans stock</label>}
        </>}
        expand={r => (
          <div className="px-6 py-3 text-sm grid sm:grid-cols-2 lg:grid-cols-4 gap-x-8 gap-y-1">
            {depots.map(d => <div key={d.id} className="flex justify-between"><span className="text-gray-600">{d.name}</span><span className="font-medium tabular-nums">{(r.depots[d.id] ?? 0).toLocaleString("fr")}</span></div>)}
            {isolated.filter(d => r.depots[d.id]).map(d => <div key={d.id} className="flex justify-between text-amber-700"><span>{d.name}</span><span className="tabular-nums">{r.depots[d.id].toLocaleString("fr")}</span></div>)}
          </div>
        )} />
      <AvailabilityModal product={detail} locale={locale} onClose={() => setDetail(null)} />
    </div>
  )
}
