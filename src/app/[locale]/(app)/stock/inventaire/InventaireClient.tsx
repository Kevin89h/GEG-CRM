"use client"

import { useState } from "react"
import { useParams, useRouter } from "next/navigation"
import Link from "next/link"
import { ClipboardList, AlertTriangle, CheckCircle, ArrowLeft, Search } from "lucide-react"
import { Button } from "@/components/ui/Button"
import { Select } from "@/components/ui/Select"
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
  products: { id: string; name: string; code: string | null }[]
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

export default function InventaireClient({ warehouses, products, sessions, current, missingMonthly }: Props) {
  const router = useRouter()
  const { locale } = useParams() as { locale: string }
  const { can } = usePerms()
  const canCount = can("stock.inventaire")
  const canValidate = can("stock.inventaire_valider")
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  // ouverture
  const [wh, setWh] = useState(warehouses[0]?.id ?? "")
  const [kind, setKind] = useState("mensuel")
  const [scope, setScope] = useState("complet")
  const [picked, setPicked] = useState<string[]>([])
  const [pickSearch, setPickSearch] = useState("")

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
    const pickList = products.filter(p => `${p.name} ${p.code ?? ""}`.toLowerCase().includes(pickSearch.toLowerCase())).slice(0, 50)
    return (
      <div className="max-w-5xl mx-auto space-y-6">
        <div>
          <h1 className="text-xl font-bold text-gray-900 flex items-center gap-2"><ClipboardList className="w-5 h-5" /> Inventaires</h1>
          <p className="text-sm text-gray-500 mt-0.5">Comptage à l&apos;aveugle, puis validation par un Admin autre que la personne qui a compté. Le stock n&apos;est ajusté qu&apos;à la validation.</p>
        </div>
        {missingMonthly.length > 0 && (
          <div className="flex items-start gap-2 p-3 rounded-lg bg-amber-50 text-amber-800 text-sm">
            <AlertTriangle className="w-4 h-4 mt-0.5" />
            <span>Inventaire mensuel non validé ce mois-ci : <strong>{missingMonthly.join(", ")}</strong>.</span>
          </div>
        )}
        {canCount && (
          <div className="bg-white rounded-xl border border-gray-100 shadow-sm p-5 space-y-4">
            <h2 className="font-semibold text-gray-800">Ouvrir un inventaire</h2>
            <div className="grid grid-cols-3 gap-3">
              <Select label="Dépôt" value={wh} onChange={e => setWh(e.target.value)} options={warehouses.map(w => ({ value: w.id, label: w.name }))} />
              <Select label="Type" value={kind} onChange={e => setKind(e.target.value)} options={[{ value: "mensuel", label: "Mensuel (obligatoire)" }, { value: "intermediaire", label: "Intermédiaire" }]} />
              <Select label="Périmètre" value={scope} onChange={e => setScope(e.target.value)} options={[{ value: "complet", label: "Tout le dépôt" }, { value: "partiel", label: "Produits choisis" }]} />
            </div>
            {scope === "partiel" && (
              <div className="space-y-2">
                <input className="w-full px-3 py-2 text-sm border border-gray-200 rounded-lg" placeholder="Rechercher un produit…" value={pickSearch} onChange={e => setPickSearch(e.target.value)} />
                <div className="max-h-48 overflow-auto border border-gray-100 rounded-lg divide-y">
                  {pickList.map(p => (
                    <label key={p.id} className="flex items-center gap-2 px-3 py-1.5 text-sm">
                      <input type="checkbox" checked={picked.includes(p.id)} onChange={e => setPicked(x => e.target.checked ? [...x, p.id] : x.filter(i => i !== p.id))} />
                      <span className="text-gray-400 w-24">{p.code}</span>{p.name}
                    </label>
                  ))}
                </div>
                <p className="text-xs text-gray-500">{picked.length} produit(s) choisi(s)</p>
              </div>
            )}
            {error && <p className="text-sm text-red-600">{error}</p>}
            <Button disabled={busy || !wh} onClick={() => run("inventaire.ouvrir", { warehouse_id: wh, kind, scope, products: scope === "partiel" ? picked : null },
              d => go(d.session_id as string))}>Ouvrir la session de comptage</Button>
          </div>
        )}
        <div className="bg-white rounded-xl border border-gray-100 shadow-sm overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 text-gray-500 text-xs uppercase"><tr>
              <th className="text-left px-4 py-2">PV</th><th className="text-left px-4 py-2">Dépôt</th><th className="text-left px-4 py-2">Type</th>
              <th className="text-left px-4 py-2">Ouvert</th><th className="text-left px-4 py-2">Validé par</th><th className="text-left px-4 py-2">Statut</th>
            </tr></thead>
            <tbody className="divide-y divide-gray-50">
              {sessions.length === 0 && <tr><td colSpan={6} className="px-4 py-6 text-center text-gray-400">Aucun inventaire</td></tr>}
              {sessions.map(s => (
                <tr key={s.id} className="hover:bg-gray-50 cursor-pointer" onClick={() => go(s.id)}>
                  <td className="px-4 py-2 font-medium">{s.number ?? "—"}</td>
                  <td className="px-4 py-2">{s.warehouse}</td>
                  <td className="px-4 py-2">{s.kind === "mensuel" ? `Mensuel ${s.period ?? ""}` : "Intermédiaire"}{s.scope === "partiel" ? " (partiel)" : ""}</td>
                  <td className="px-4 py-2">{formatDate(s.createdAt)} — {s.createdBy}</td>
                  <td className="px-4 py-2">{s.validatedBy ? `${s.validatedBy}, ${formatDate(s.validatedAt!)}` : "—"}</td>
                  <td className="px-4 py-2"><span className={`px-2 py-0.5 rounded-full text-xs ${STATUS[s.status]?.cls}`}>{STATUS[s.status]?.label ?? s.status}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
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
    counts: rows.map(r => ({ product_id: r.productId, counted: values[r.productId]?.counted, recount: values[r.productId]?.recount, justification: values[r.productId]?.justification })),
  })
  const set = (id: string, k: "counted" | "recount" | "justification", v: string) => setValues(x => ({ ...x, [id]: { ...x[id], [k]: v } }))

  return (
    <div className="max-w-6xl mx-auto space-y-4">
      <Link href={`/${locale}/stock/inventaire`} className="inline-flex items-center gap-1.5 text-sm text-gray-500 hover:text-gray-800"><ArrowLeft className="w-4 h-4" /> Inventaires</Link>
      <div className="flex items-start justify-between">
        <div>
          <h1 className="text-xl font-bold text-gray-900">{session.number ?? "Inventaire"} — {session.warehouse}</h1>
          <p className="text-sm text-gray-500">{session.kind === "mensuel" ? `Mensuel ${session.period ?? ""}` : "Intermédiaire"} · ouvert par {session.createdBy} le {formatDate(session.createdAt)}</p>
        </div>
        <span className={`px-2.5 py-1 rounded-full text-xs ${STATUS[session.status]?.cls}`}>{STATUS[session.status]?.label}</span>
      </div>
      {counting && <p className="text-sm text-blue-700 bg-blue-50 rounded-lg p-3">Comptage à l&apos;aveugle : saisissez la quantité physique comptée. Le stock du CRM s&apos;affichera après la soumission.</p>}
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
        {(counting || reviewing) && canCount && <Button variant="ghost" disabled={busy} onClick={() => { if (window.confirm("Annuler cet inventaire ? Aucun stock ne sera modifié.")) run("inventaire.annuler", { session_id: session.id }, () => go()) }}>Annuler l&apos;inventaire</Button>}
        {(counting || reviewing) && canCount && <Button variant="secondary" disabled={busy} onClick={saveCounts}>Enregistrer</Button>}
        {counting && canCount && <Button disabled={busy || missing > 0} title={missing ? `${missing} produit(s) non compté(s)` : ""}
          onClick={async () => { if (await saveCounts()) run("inventaire.soumettre", { session_id: session.id }) }}>Soumettre le comptage{missing ? ` (${missing} restant)` : ""}</Button>}
        {reviewing && canValidate && <Button disabled={busy || unjustified > 0} title={unjustified ? `${unjustified} écart(s) sans justification` : ""}
          onClick={async () => { if (await saveCounts() && window.confirm(`Valider l'inventaire ? ${gaps.length} ajustement(s) de stock seront enregistrés.`)) run("inventaire.valider", { session_id: session.id }) }}>
          Valider et ajuster le stock</Button>}
      </div>
    </div>
  )
}
