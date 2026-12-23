"use client"

import { useState } from "react"
import { useParams, useRouter } from "next/navigation"
import Link from "next/link"
import { AlertTriangle, CheckCircle, ArrowLeft, Plus, Search, X } from "lucide-react"
import { Button } from "@/components/ui/Button"
import { DataTable } from "@/components/ui/DataTable"
import { Modal } from "@/components/ui/Modal"
import { ProductSelect, productText, type PickProduct } from "@/components/purchase/ProductSelect"
import { StockTitle } from "@/components/stock/StockNav"
import { usePerms } from "@/components/PermissionsProvider"
import { stockOp } from "@/lib/stock-ops-client"
import { formatDate } from "@/lib/utils"

export interface Session {
  id: string; number: string | null; warehouse: string; kind: string; period: string | null; scope: string; status: string
  createdBy: string; createdAt: string; validatedBy: string | null; validatedAt: string | null
}
export interface CountRow {
  productId: string; name: string; code: string | null; counted: number | null; recount: number | null
  theoretical: number | null; justification: string | null; countedBy: string | null
}
interface Props {
  warehouses: { id: string; name: string }[]
  products: PickProduct[]
  openNew: boolean; initialProduct: string | null
  sessions: Session[]
  current: { session: Session; rows: CountRow[] } | null
  missingMonthly: string[]
}

const STATUS: Record<string, { label: string; cls: string }> = {
  comptage: { label: "Comptage en cours", cls: "bg-blue-50 text-blue-700" },
  a_valider: { label: "À valider", cls: "bg-amber-50 text-amber-700" },
  valide: { label: "Validé", cls: "bg-emerald-50 text-emerald-700" },
  annule: { label: "Annulé", cls: "bg-gray-100 text-gray-500" },
}

export default function InventaireClient({ warehouses, products, sessions, current, missingMonthly, openNew, initialProduct }: Props) {
  const router = useRouter()
  const { locale } = useParams() as { locale: string }
  const { can } = usePerms()
  const canCount = can("stock.inventaire")
  const canValidate = can("stock.inventaire_valider")
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  // ouverture
  const [wh, setWh] = useState("")   // chosen by the user (AR-17)
  const [retyped, setRetyped] = useState<Set<string>>(new Set())   // recounted during this visit: compared with today's stock
  const [opening, setOpening] = useState(openNew)
  const [ask, setAsk] = useState<{ title: string; text: string; ok: string; go: () => void } | null>(null)
  const [kind, setKind] = useState(initialProduct ? "intermediaire" : "mensuel")
  const [scope, setScope] = useState(initialProduct ? "partiel" : "complet")
  const [picked, setPicked] = useState<string[]>(initialProduct ? [initialProduct] : [])

  // saisie
  const [values, setValues] = useState<Record<string, { counted: string; recount: string; justification: string }>>(() =>
    Object.fromEntries((current?.rows ?? []).map(r => [r.productId, {
      counted: r.counted == null ? "" : String(r.counted), recount: r.recount == null ? "" : String(r.recount), justification: r.justification ?? "",
    }])))
  const [search, setSearch] = useState("")

  const go = (id?: string) => router.push(`/${locale}/stock/inventaire${id ? `?session=${id}` : ""}`)
  async function run(action: string, data: Record<string, unknown>, after?: (d: Record<string, unknown>) => void) {
    setBusy(true); setError(null)
    const r = await stockOp(action, data)
    setBusy(false)
    if (!r.ok) { setError(r.error); return false }
    after?.(r.data); router.refresh(); return true
  }

  // ------------------------------------------------------------------ liste et ouverture
  if (!current) {
    const field = "w-full mt-1 px-3 py-2 text-sm font-normal border border-gray-200 rounded-lg bg-white"
    return (
      <div className="space-y-4">
        <StockTitle title="Inventaires" subtitle="Comptage sans voir le stock du CRM, justification des écarts, puis validation par un Admin qui n'a pas compté. Le stock n'est ajusté qu'à la validation.">
          {canCount && !opening && <Button onClick={() => setOpening(true)}><Plus className="w-4 h-4" /> Nouvel inventaire</Button>}
        </StockTitle>
        {missingMonthly.length > 0 && <p className="flex items-start gap-2 px-4 py-2.5 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 text-sm"><AlertTriangle className="w-4 h-4 mt-0.5" /> Inventaire mensuel non validé ce mois-ci : {missingMonthly.join(", ")}.</p>}
        {canCount && opening && (
          <section className="bg-white rounded-xl border border-gray-200 shadow-sm p-5 space-y-4 text-sm font-medium text-gray-700">
            <div className="flex justify-between"><h2 className="font-semibold text-gray-900 text-base">Nouvel inventaire</h2><button type="button" aria-label="Fermer" onClick={() => setOpening(false)} className="text-gray-400 hover:text-gray-700"><X className="w-5 h-5" /></button></div>
            <div className="grid sm:grid-cols-3 gap-4">
              <label>Dépôt<select className={field} value={wh} onChange={e => setWh(e.target.value)}><option value="">Choisir un dépôt…</option>{warehouses.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</select></label>
              <label>Type<select className={field} value={kind} onChange={e => setKind(e.target.value)}><option value="mensuel">Mensuel (obligatoire)</option><option value="intermediaire">Intermédiaire</option></select></label>
              <label>Produits à compter<select className={field} value={scope} onChange={e => setScope(e.target.value)}><option value="complet">Tout le dépôt</option><option value="partiel">Produits choisis</option></select></label>
            </div>
            {scope === "partiel" && <div className="space-y-2">
              <ProductSelect label="Ajouter un produit" products={products.filter(p => !picked.includes(p.id))} value={null} onPick={p => setPicked(x => [...x, p.id])} />
              <ul className="font-normal divide-y divide-gray-100">{picked.map(id => { const p = products.find(x => x.id === id); return <li key={id} className="flex justify-between py-1.5"><span>{p && productText(p)}</span><button type="button" aria-label="Retirer" className="text-gray-400 hover:text-red-600" onClick={() => setPicked(x => x.filter(i => i !== id))}><X className="w-4 h-4" /></button></li> })}</ul></div>}
            {error && <p role="alert" className="font-normal text-red-700 bg-red-50 rounded-lg px-3 py-2">{error}</p>}
            <div className="flex justify-end"><Button disabled={busy || !wh || (scope === "partiel" && !picked.length)} onClick={() => run("inventaire.ouvrir", { warehouse_id: wh, kind, scope, products: scope === "partiel" ? picked : null }, d => go(d.session_id as string))}>Commencer le comptage</Button></div>
          </section>
        )}
        <DataTable name="inventaires" rows={sessions} rowKey={s => s.id} initialSort={{ key: "at", dir: "desc" }} empty="Aucun inventaire" columns={[
          { key: "number", label: "Référence", value: s => s.number ?? "En cours", render: s => <span><Link className="font-medium text-blue-700 hover:underline" href={`/${locale}/stock/inventaire?session=${s.id}`}>{s.number ?? "En cours"}</Link><span className="block text-xs text-gray-500">PV d&apos;inventaire</span></span> },
          { key: "at", label: "Ouvert le", type: "date", value: s => s.createdAt },
          { key: "warehouse", label: "Dépôt", type: "list", value: s => s.warehouse },
          { key: "kind", label: "Type", type: "list", value: s => s.kind === "mensuel" ? "Mensuel" : "Intermédiaire" },
          { key: "scope", label: "Produits", type: "list", value: s => s.scope === "partiel" ? "Choisis" : "Tout le dépôt" },
          { key: "by", label: "Ouvert par", type: "list", value: s => s.createdBy },
          { key: "validated", label: "Validé par", type: "list", value: s => s.validatedBy },
          { key: "validatedAt", label: "Validé le", type: "date", value: s => s.validatedAt },
          { key: "status", label: "Statut", type: "list", value: s => STATUS[s.status]?.label ?? s.status, render: s => <span className={`px-2 py-0.5 rounded text-xs font-medium whitespace-nowrap ${STATUS[s.status]?.cls}`}>{STATUS[s.status]?.label ?? s.status}</span> },
        ]} />
      </div>
    )
  }

  // ------------------------------------------------------------------ session
  const { session, rows } = current
  const counting = session.status === "comptage"
  const reviewing = session.status === "a_valider"
  const shown = rows.filter(r => `${r.name} ${r.code ?? ""}`.toLowerCase().includes(search.toLowerCase()))
  const missing = rows.filter(r => (values[r.productId]?.counted ?? "") === "").length
  const final = (r: CountRow) => { const v = values[r.productId]; return v?.recount !== "" && v?.recount != null ? Number(v.recount) : r.counted }
  const gaps = rows.filter(r => r.theoretical != null && final(r) !== r.theoretical)
  const unjustified = gaps.filter(r => !(values[r.productId]?.justification ?? "").trim()).length

  const saveCounts = () => run("inventaire.compter", {
    session_id: session.id,
    counts: rows.map(r => ({ product_id: r.productId, counted: values[r.productId]?.counted, recount: values[r.productId]?.recount, recounted: retyped.has(r.productId), justification: values[r.productId]?.justification })),
  })
  const set = (id: string, k: "counted" | "recount" | "justification", v: string) => {
    if (k === "recount") setRetyped(x => new Set(x).add(id))
    setValues(x => ({ ...x, [id]: { ...x[id], [k]: v } }))
  }

  return (
    <div className="space-y-4">
      <Link href={`/${locale}/stock/inventaire`} className="inline-flex items-center gap-1.5 text-sm text-gray-500 hover:text-gray-800"><ArrowLeft className="w-4 h-4" /> Inventaires</Link>
      <div className="flex items-start justify-between">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">{session.number ?? "Inventaire"} — {session.warehouse}</h1>
          <p className="text-sm text-gray-500">{session.kind === "mensuel" ? `Mensuel ${session.period ?? ""}` : "Intermédiaire"} · ouvert par {session.createdBy} le {formatDate(session.createdAt)}</p>
        </div>
        <span className={`px-2.5 py-1 rounded-full text-xs ${STATUS[session.status]?.cls}`}>{STATUS[session.status]?.label}</span>
      </div>
      {counting && <p className="text-sm text-blue-700 bg-blue-50 rounded-lg p-3">Saisissez les quantités comptées dans le dépôt. Le stock du CRM s&apos;affiche seulement après la soumission.</p>}
      {reviewing && <p className="text-sm text-amber-800 bg-amber-50 rounded-lg p-3">{gaps.length} écart(s). Recomptez si besoin et justifiez chaque écart. La validation doit être faite par un Admin ou un Super admin qui n&apos;a pas compté.</p>}
      {session.status === "valide" && <p className="text-sm text-emerald-700 bg-emerald-50 rounded-lg p-3 flex items-center gap-2"><CheckCircle className="w-4 h-4" /> Validé par {session.validatedBy} le {formatDate(session.validatedAt!)} : le stock a été ajusté et le PV est au registre des documents.</p>}

      <div className="relative"><Search className="w-4 h-4 absolute left-3 top-2.5 text-gray-400" />
        <input className="w-full pl-9 pr-3 py-2 text-sm border border-gray-200 rounded-lg" placeholder="Rechercher…" value={search} onChange={e => setSearch(e.target.value)} /></div>

      <div className="bg-white rounded-xl border border-gray-100 shadow-sm overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-gray-50 text-gray-500 text-xs uppercase"><tr>
            <th className="text-left px-3 py-2">Code</th><th className="text-left px-3 py-2">Produit</th><th className="text-right px-3 py-2">Compté</th>
            {!counting && <><th className="text-right px-3 py-2">Stock CRM</th><th className="text-right px-3 py-2">Recompté</th><th className="text-right px-3 py-2">Écart</th><th className="text-left px-3 py-2">Justification</th></>}
          </tr></thead>
          <tbody className="divide-y divide-gray-50">
            {shown.map(r => {
              const v = values[r.productId] ?? { counted: "", recount: "", justification: "" }
              const gap = r.theoretical == null ? null : (final(r) ?? 0) - r.theoretical
              return (
                <tr key={r.productId} className={gap ? "bg-amber-50/40" : ""}>
                  <td className="px-3 py-1.5 text-gray-400">{r.code}</td>
                  <td className="px-3 py-1.5">{r.name}</td>
                  <td className="px-3 py-1.5 text-right">
                    {counting && canCount
                      ? <input type="number" min="0" step="any" className="w-24 px-2 py-1 border border-gray-200 rounded text-right" value={v.counted} onChange={e => set(r.productId, "counted", e.target.value)} />
                      : r.counted}
                  </td>
                  {!counting && <>
                    <td className="px-3 py-1.5 text-right text-gray-500">{r.theoretical}</td>
                    <td className="px-3 py-1.5 text-right">{reviewing && canCount
                      ? <input type="number" min="0" step="any" className="w-24 px-2 py-1 border border-gray-200 rounded text-right" value={v.recount} onChange={e => set(r.productId, "recount", e.target.value)} />
                      : r.recount ?? ""}</td>
                    <td className={`px-3 py-1.5 text-right font-medium ${gap ? (gap > 0 ? "text-emerald-700" : "text-red-600") : "text-gray-300"}`}>{gap ? (gap > 0 ? `+${gap}` : gap) : "0"}</td>
                    <td className="px-3 py-1.5">{reviewing && canCount && gap
                      ? <input className="w-full px-2 py-1 border border-gray-200 rounded" placeholder="Motif de l'écart" value={v.justification} onChange={e => set(r.productId, "justification", e.target.value)} />
                      : r.justification ?? ""}</td>
                  </>}
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>

      {error && <p className="text-sm text-red-600 whitespace-pre-line">{error}</p>}
      <div className="flex flex-wrap gap-2 justify-end">
        {(counting || reviewing) && canCount && <Button variant="ghost" disabled={busy} onClick={() => setAsk({ title: "Annuler cet inventaire ?", text: "Aucun stock ne sera modifié.", ok: "Annuler l'inventaire", go: () => { setAsk(null); run("inventaire.annuler", { session_id: session.id }, () => go()) } })}>Annuler l&apos;inventaire</Button>}
        {(counting || reviewing) && canCount && <Button variant="secondary" disabled={busy} onClick={saveCounts}>Enregistrer</Button>}
        {counting && canCount && <Button disabled={busy || missing > 0} title={missing ? `${missing} produit(s) non compté(s)` : ""}
          onClick={async () => { if (await saveCounts()) run("inventaire.soumettre", { session_id: session.id }) }}>Soumettre le comptage{missing ? ` (${missing} restant)` : ""}</Button>}
        {reviewing && canValidate && <Button disabled={busy || unjustified > 0} title={unjustified ? `${unjustified} écart(s) sans justification` : ""}
          onClick={() => setAsk({ title: "Valider l'inventaire ?", text: `${gaps.length} ajustement(s) de stock seront enregistrés. Le PV sera créé et ne pourra plus être modifié.`, ok: "Valider et ajuster", go: async () => { setAsk(null); if (!canCount || await saveCounts()) run("inventaire.valider", { session_id: session.id }) } })}>
          Valider et ajuster le stock</Button>}
      </div>
      <Modal open={!!ask} onClose={() => setAsk(null)} title={ask?.title ?? ""}>
        <p className="text-sm text-gray-700">{ask?.text}</p>
        <div className="flex justify-end gap-2 mt-5"><Button variant="secondary" onClick={() => setAsk(null)}>Revenir</Button><Button disabled={busy} onClick={() => ask?.go()}>{ask?.ok}</Button></div>
      </Modal>
    </div>
  )
}
