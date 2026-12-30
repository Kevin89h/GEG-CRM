"use client"

import { useState } from "react"
import Link from "next/link"
import { useParams, useRouter } from "next/navigation"
import { CheckCircle, FileText } from "lucide-react"
import { Button } from "@/components/ui/Button"
import { dateFr } from "@/components/ui/DataTable"
import { Modal } from "@/components/ui/Modal"
import { CountFilters, CountTable, Gap, countInput, matches, noteInput, type CountColumn, type CountProduct } from "@/components/stock/CountTable"
import { usePerms } from "@/components/PermissionsProvider"
import { SESSION_KIND, sessionStatus } from "@/lib/inventory-labels"
import { stockOp } from "@/lib/stock-ops-client"
import type { Session } from "./InventaireClient"

export interface CountRow extends CountProduct { counted: number | null; recount: number | null; theoretical: number | null; justification: string | null; countedBy: string | null }
type Entry = { counted: string; recount: string; justification: string }
const n = (v: number | null) => v == null ? "-" : v.toLocaleString("fr", { maximumFractionDigits: 3 })
const diff = (a: number, b: number) => Math.round((a - b) * 1000) / 1000

/**
 * One count (blind until it is submitted) or one adjustment. Whoever entered, counted or recounted never validates:
 * said here, enforced by the database.
 */
export default function SessionClient({ session, rows, author, counted: iCounted }: { session: Session; rows: CountRow[]; author: boolean; counted: boolean }) {
  const router = useRouter()
  const { locale } = useParams() as { locale: string }
  const { can } = usePerms()
  const adjustment = session.kind === "ajustement", counting = session.status === "comptage", reviewing = session.status === "a_valider"
  const canCount = can("stock.inventaire") && !adjustment, canValidate = can("stock.inventaire_valider")
  const [values, setValues] = useState<Record<string, Entry>>(() => Object.fromEntries(rows.map(r => [r.productId, { counted: r.counted == null ? "" : String(r.counted), recount: r.recount == null ? "" : String(r.recount), justification: r.justification ?? "" }])))
  const [retyped, setRetyped] = useState<Set<string>>(new Set())   // recounted during this visit: compared with today's stock
  const [dirty, setDirty] = useState(false)
  const [search, setSearch] = useState(""), [category, setCategory] = useState(""), [onlyGaps, setOnlyGaps] = useState(false)
  const [error, setError] = useState<string | null>(null), [saved, setSaved] = useState(false), [busy, setBusy] = useState(false)
  const [dialog, setDialog] = useState<"cancel" | "validate" | null>(null)
  const [reason, setReason] = useState("")

  async function run(action: string, data: Record<string, unknown> = {}) {
    setBusy(true); setError(null); setSaved(false)
    const r = await stockOp(action, { session_id: session.id, ...data })
    setBusy(false); setDialog(null)
    if (!r.ok) { setError(r.error); return false }
    router.refresh(); return true
  }
  const set = (id: string, k: keyof Entry, v: string) => { if (k === "recount") setRetyped(x => new Set(x).add(id)); setDirty(true); setSaved(false); setValues(x => ({ ...x, [id]: { ...x[id], [k]: v } })) }
  const save = async () => {
    const ok = await run("inventaire.compter", { counts: rows.map(r => ({ product_id: r.productId, ...values[r.productId], recounted: retyped.has(r.productId) })) })
    if (ok) { setDirty(false); setRetyped(new Set()); setSaved(true) }
    return ok
  }
  const final = (r: CountRow) => { const v = values[r.productId]?.recount; return reviewing && v !== "" && v != null ? Number(v) : r.recount ?? r.counted ?? 0 }
  const gapOf = (r: CountRow) => r.theoretical == null ? null : diff(final(r), r.theoretical)
  const gaps = rows.filter(r => gapOf(r)), missing = rows.filter(r => (values[r.productId]?.counted ?? "") === "").length
  const unjustified = gaps.filter(r => !(values[r.productId]?.justification ?? "").trim()).length
  const shown = rows.filter(r => matches(r, search, category) && (!onlyGaps || !!gapOf(r)))
  const status = sessionStatus(session.kind, session.status)

  const columns: CountColumn<CountRow>[] = counting
    ? [{ label: "Quantité comptée", right: true, cell: r => canCount ? <input aria-label={`Quantité comptée, ${r.name}`} type="number" inputMode="decimal" min="0" step="any" className={countInput} value={values[r.productId]?.counted ?? ""} onChange={e => set(r.productId, "counted", e.target.value)} /> : n(r.counted) }]
    : [
      { label: adjustment ? "Stock avant" : "Stock CRM", right: true, cell: r => <span className="text-gray-600">{n(r.theoretical)}</span> },
      { label: adjustment ? "Quantité constatée" : "Quantité comptée", right: true, cell: r => n(r.counted) },
      ...(adjustment ? [] : [{ label: "Recomptage", right: true, cell: (r: CountRow) => reviewing && canCount ? <input aria-label={`Recomptage, ${r.name}`} type="number" inputMode="decimal" min="0" step="any" className={countInput} value={values[r.productId]?.recount ?? ""} onChange={e => set(r.productId, "recount", e.target.value)} /> : n(r.recount) }]),
      { label: "Écart", right: true, cell: r => <Gap value={gapOf(r)} /> },
      { label: "Justification", cell: r => reviewing && canCount && gapOf(r) ? <input aria-label={`Justification, ${r.name}`} className={noteInput} placeholder="Motif de l'écart (obligatoire)" value={values[r.productId]?.justification ?? ""} onChange={e => set(r.productId, "justification", e.target.value)} /> : <span className="text-gray-700">{r.justification ?? "-"}</span> },
    ]
  const up = gaps.reduce((s, r) => s + Math.max(gapOf(r)!, 0), 0), down = gaps.reduce((s, r) => s + Math.min(gapOf(r)!, 0), 0)

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">{SESSION_KIND[session.kind] ?? "Inventaire"} - {session.warehouse}</h1>
          <p className="text-sm text-gray-600">{[session.number, session.period, `${adjustment ? "proposé" : "ouvert"} par ${session.createdBy} le ${dateFr(session.createdAt)}`].filter(Boolean).join(" · ")}</p>
          {session.notes && <p className="text-sm text-gray-600 mt-1">Note : {session.notes}</p>}
        </div>
        <span className={`px-2.5 py-1 rounded-full text-xs font-medium ${status.cls}`}>{status.label}</span>
      </div>
      {counting && <p className="text-sm text-blue-800 bg-blue-50 rounded-lg p-3">Saisissez les quantités comptées dans le dépôt. Le stock du CRM s&apos;affiche seulement après la soumission.</p>}
      {reviewing && <p className="text-sm text-amber-900 bg-amber-50 rounded-lg p-3">{gaps.length ? `${gaps.length} écart(s).` : "Aucun écart."} {adjustment ? "Le stock n'a pas encore changé." : "Recomptez si besoin et justifiez chaque écart."} {iCounted ? `Vous avez ${author && adjustment ? "proposé cet ajustement" : "participé à ce comptage"} : la validation revient à un autre Admin.` : "La validation revient à un Admin ou un Super admin qui n'a ni saisi ni recompté."}</p>}
      {session.status === "valide" && <p className="text-sm text-emerald-800 bg-emerald-50 rounded-lg p-3 flex items-start gap-2"><CheckCircle className="w-4 h-4 mt-0.5 flex-shrink-0" /><span>Validé par {session.validatedBy} le {dateFr(session.validatedAt)} : le stock a été ajusté. Le PV est dans les <Link className="font-medium underline" href={`/${locale}/stock/documents`}>documents</Link> et les écarts dans les <Link className="font-medium underline" href={`/${locale}/stock/mouvements`}>mouvements</Link>.</span></p>}
      {session.status === "annule" && <p className="text-sm text-gray-700 bg-gray-100 rounded-lg p-3">{adjustment ? "Refusé" : "Annulé"}{session.cancelledBy ? ` par ${session.cancelledBy}` : ""}{session.cancelReason ? ` : ${session.cancelReason}` : ""}. Le stock n&apos;a pas changé.</p>}

      <CountFilters rows={rows} search={search} category={category} onSearch={setSearch} onCategory={setCategory}>
        {!counting && <label className="flex items-center gap-1.5 text-sm text-gray-600"><input type="checkbox" checked={onlyGaps} onChange={e => setOnlyGaps(e.target.checked)} /> Écarts seulement</label>}
        <span className="text-xs text-gray-500">{shown.length === rows.length ? `${rows.length} produit(s)` : `${shown.length} sur ${rows.length}`}</span>
      </CountFilters>
      <CountTable rows={shown} columns={columns} tone={r => gapOf(r) ? "bg-amber-50" : ""} empty={rows.length ? "Aucun produit ne correspond à la recherche" : "Aucun produit à compter"} />

      {error && <p role="alert" className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-4 py-2.5 whitespace-pre-line">{error}</p>}
      {saved && <p role="status" className="text-sm text-emerald-800">Saisie enregistrée.</p>}
      <div className="flex flex-wrap gap-2 justify-end">
        {session.status === "valide" && <Link href={`/${locale}/stock/documents`} className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg border border-gray-200 bg-white text-gray-700 hover:bg-gray-50"><FileText className="w-4 h-4" /> Voir les documents</Link>}
        {(counting || reviewing) && canCount && <Button variant="ghost" disabled={busy} onClick={() => setDialog("cancel")}>Annuler l&apos;inventaire</Button>}
        {reviewing && adjustment && canValidate && <Button variant="secondary" disabled={busy} onClick={() => setDialog("cancel")}>{author ? "Retirer ma demande" : "Refuser"}</Button>}
        {(counting || reviewing) && canCount && <Button variant="secondary" disabled={busy || !dirty} onClick={save}>Enregistrer la saisie</Button>}
        {counting && canCount && <Button disabled={busy || missing > 0} title={missing ? `${missing} produit(s) non compté(s)` : undefined} onClick={async () => { if (!dirty || await save()) run("inventaire.soumettre") }}>Soumettre le comptage{missing ? ` (${missing} restant)` : ""}</Button>}
        {reviewing && canValidate && !iCounted && <Button disabled={busy || unjustified > 0 || dirty} title={dirty ? "Une saisie n'est pas enregistrée" : unjustified ? `${unjustified} écart(s) sans justification` : undefined} onClick={() => setDialog("validate")}>Valider et ajuster le stock</Button>}
      </div>
      {reviewing && !iCounted && canValidate && canCount && <p className="text-xs text-gray-500 text-right">Si vous recomptez vous-même un produit, un autre Admin devra valider.</p>}

      <Modal open={dialog === "validate"} onClose={() => setDialog(null)} title={adjustment ? "Valider l'ajustement ?" : "Valider l'inventaire ?"}>
        <div className="space-y-3 text-sm text-gray-700">
          <p>{gaps.length ? `Le stock de ${session.warehouse} sera ajusté sur ${gaps.length} produit(s) : ${n(up)} unité(s) en plus, ${n(Math.abs(down))} en moins.` : "Aucun écart : le stock ne change pas."}</p>
          <ul className="max-h-56 overflow-y-auto divide-y divide-gray-100">{gaps.map(r => <li key={r.productId} className="flex justify-between gap-3 py-1.5"><span>{r.code} - {r.name}</span><span className="whitespace-nowrap tabular-nums">{n(r.theoretical)} → {n(final(r))} <Gap value={gapOf(r)} /></span></li>)}</ul>
          <p>Le mouvement et le PV sont créés automatiquement et ne pourront plus être modifiés.</p>
          <div className="flex justify-end gap-2"><Button variant="secondary" onClick={() => setDialog(null)}>Revenir</Button><Button disabled={busy} onClick={() => run("inventaire.valider")}>Valider et ajuster</Button></div>
        </div>
      </Modal>
      <Modal open={dialog === "cancel"} onClose={() => setDialog(null)} title={adjustment ? (author ? "Retirer cette demande d'ajustement ?" : "Refuser cet ajustement ?") : "Annuler cet inventaire ?"}>
        <div className="space-y-3 text-sm text-gray-700">
          <p>Aucun stock ne sera modifié. La demande reste dans l&apos;historique.</p>
          <label className="block font-medium">Motif{adjustment ? " *" : " (facultatif)"}<input className="w-full mt-1 px-3 py-2 font-normal border border-gray-200 rounded-lg" value={reason} onChange={e => setReason(e.target.value)} /></label>
          <div className="flex justify-end gap-2"><Button variant="secondary" onClick={() => setDialog(null)}>Revenir</Button><Button variant="danger" disabled={busy || (adjustment && !reason.trim())} onClick={() => run("inventaire.annuler", { reason })}>{adjustment ? (author ? "Retirer la demande" : "Refuser l'ajustement") : "Annuler l'inventaire"}</Button></div>
        </div>
      </Modal>
    </div>
  )
}
