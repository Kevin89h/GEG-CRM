"use client"

import { useRef, useState, type ReactNode } from "react"
import Link from "next/link"
import { useParams, useRouter } from "next/navigation"
import { Paperclip, Plus, X } from "lucide-react"
import { Button } from "@/components/ui/Button"
import { DataTable } from "@/components/ui/DataTable"
import { Modal } from "@/components/ui/Modal"
import { ProductSelect, type PickProduct } from "@/components/purchase/ProductSelect"
import { StockTitle } from "@/components/stock/StockNav"
import { usePerms } from "@/components/PermissionsProvider"
import { stockOp, shortageLines } from "@/lib/stock-ops-client"
import { cn } from "@/lib/utils"

export interface OpLine { id: string; product: string; quantity: number; sent?: number; received?: number; gapReason?: string | null; condition?: string }
/** Whatever has its own procedure never goes through an exceptional move (GEG 29/12/2026; also refused by the database). */
const PROCEDURES = [
  { key: "livraison", label: "Livraison à un client", how: "Une livraison client passe par un bon de livraison.", go: "Ouvrir les livraisons", path: "ventes/bons-livraison" },
  { key: "reception", label: "Réception d'un fournisseur", how: "Une réception passe par un bon de réception, depuis la commande fournisseur.", go: "Ouvrir les achats", path: "achats" },
  { key: "correction", label: "Correction d'une quantité", how: "Une correction de quantité passe par un inventaire, ou par un ajustement saisi par un Admin.", go: "Ouvrir un inventaire", path: "stock/inventaire?nouveau=1" },
  { key: "transfert", label: "Déplacement entre deux dépôts", how: "Un déplacement passe par un transfert.", go: "Ouvrir un transfert", path: "stock/operations?onglet=transferts&nouveau=1" },
  { key: "consommation", label: "Consommation interne", how: "Une consommation interne a son propre bon.", go: "Ouvrir une consommation interne", path: "stock/operations?onglet=consommations&nouveau=1" },
  { key: "retour_client", label: "Retour d'un client", how: "Un retour client part de la facture livrée.", go: "Ouvrir un retour client", path: "stock/operations?onglet=retours_client&nouveau=1" },
  { key: "retour_fournisseur", label: "Retour à un fournisseur", how: "Un retour fournisseur part de la commande reçue.", go: "Ouvrir un retour fournisseur", path: "stock/operations?onglet=retours_fournisseur&nouveau=1" },
  { key: "rebut", label: "Casse, perte, vol ou rebut", how: "Une casse, une perte ou un rebut passe par une mise au rebut.", go: "Ouvrir une mise au rebut", path: "stock/operations?onglet=rebut&nouveau=1" },
]
type Kind = "transfert" | "consommation" | "rebut" | "retour_client" | "retour_fournisseur" | "exceptionnel"
export interface Op {
  id: string; kind: Kind; number: string | null; status: string; warehouse: string; toWarehouse?: string; party: string | null
  createdBy: string; createdAt: string; validatedBy: string | null; info: string; lines: OpLine[]; files: string[]
  /** exceptional move: "no dedicated procedure" declared; operations already under way for its products */
  noProcess?: boolean; pending?: string[]
}
interface Props { todo: ReactNode; todoCount: number; initialDepot: string; tab: string; openNew: boolean; initialProduct: string; piece: string | null; warehouses: { id: string; name: string }[]; products: PickProduct[]; stock: Record<string, Record<string, number>>; ops: Op[] }

const TABS: { key: string; kind: Kind; label: string; create: string; doc: string }[] = [
  { key: "transferts", kind: "transfert", label: "Transferts", create: "Nouveau transfert", doc: "Bon de transfert" },
  { key: "consommations", kind: "consommation", label: "Consommations internes", create: "Nouvelle consommation", doc: "Bon de sortie interne" },
  { key: "retours_client", kind: "retour_client", label: "Retours clients", create: "Nouveau retour client", doc: "Bon de retour client" },
  { key: "retours_fournisseur", kind: "retour_fournisseur", label: "Retours fournisseurs", create: "Nouveau retour fournisseur", doc: "Bon de retour fournisseur" },
  { key: "rebut", kind: "rebut", label: "Casse, pertes et rebuts", create: "Nouvelle mise au rebut", doc: "PV de rebut" },
  { key: "exceptionnels", kind: "exceptionnel", label: "Mouvements exceptionnels", create: "Nouveau mouvement exceptionnel", doc: "Bon de mouvement exceptionnel" },
]
const STATUS: Record<string, { label: string; cls: string }> = {
  draft: { label: "Brouillon", cls: "bg-gray-100 text-gray-700" }, brouillon: { label: "Brouillon", cls: "bg-gray-100 text-gray-700" },
  in_transit: { label: "En transit", cls: "bg-blue-50 text-blue-800" }, partially_received: { label: "Reçu en partie", cls: "bg-blue-50 text-blue-800" },
  gap_pending: { label: "Écart à valider", cls: "bg-amber-50 text-amber-800" }, received: { label: "Reçu", cls: "bg-emerald-50 text-emerald-800" },
  closed: { label: "Clôturé avec écart", cls: "bg-emerald-50 text-emerald-800" }, valide: { label: "Validé", cls: "bg-emerald-50 text-emerald-800" },
  cancelled: { label: "Annulé", cls: "bg-gray-100 text-gray-500" }, annule: { label: "Annulé", cls: "bg-gray-100 text-gray-500" },
}
const input = "w-full px-3 py-2 text-sm font-normal border border-gray-200 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
type DraftLine = { key: number; product_id: string; quantity: string; condition?: string; ref?: string; label?: string; max?: number }
let seq = 0
const line = (x: Partial<DraftLine> = {}): DraftLine => ({ key: ++seq, product_id: "", quantity: "", ...x })
const F = ({ label, children }: { label: string; children: ReactNode }) => <label className="block text-sm font-medium text-gray-700"><span className="block mb-1">{label}</span>{children}</label>

export default function OperationsClient({ todo, todoCount, initialDepot, tab, openNew, initialProduct, piece, warehouses, products, stock, ops }: Props) {
  const router = useRouter()
  const { locale } = useParams() as { locale: string }
  const { can } = usePerms()   // display only: checked again by the API, then by the database
  const cur = TABS.find(t => t.key === tab) ?? TABS[0], kind = cur.kind, onTodo = !TABS.some(t => t.key === tab)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [ask, setAsk] = useState<{ title: string; text: string; ok: string; go: () => Promise<unknown> } | null>(null)
  const right = { transfert: "stock.transfert", consommation: "stock.mouvement_manuel", rebut: "stock.retour_saisir", retour_client: "stock.retour_saisir", retour_fournisseur: "stock.retour_saisir", exceptionnel: "stock.mouvement_manuel" }[kind]
  const canCreate = can(right), canValidate = kind === "consommation" ? can("stock.mouvement_manuel") : can("stock.retour_valider")
  const [creating, setCreating] = useState(openNew && canCreate && !onTodo)
  // no depot is ever chosen on behalf of the user (AR-17): it is empty, or the one whose sheet they come from
  const [wh, setWh] = useState(initialDepot), [wh2, setWh2] = useState("")
  const [lines, setLines] = useState<DraftLine[]>(() => [line({ product_id: initialProduct })])
  const [f, setF] = useState<Record<string, string>>({})
  const [files, setFiles] = useState<{ path: string; name: string }[]>([])
  const [source, setSource] = useState<{ id: string; label: string } | null>(null)
  const [recv, setRecv] = useState<Record<string, { quantity: string; gap: string }>>({})
  const [note, setNote] = useState<Record<string, string>>({})
  const fileRef = useRef<HTMLInputElement>(null)
  const isReturn = kind === "retour_client" || kind === "retour_fournisseur"
  const set = (k: string, v: string) => { setError(null); setF(x => ({ ...x, [k]: v })) }
  const patch = (key: number, p: Partial<DraftLine>) => setLines(ls => ls.map(l => l.key === key ? { ...l, ...p } : l))
  const close = () => { setCreating(false); setLines([line()]); setF({}); setSource(null); setFiles([]); setWh(""); setWh2(""); setError(null) }

  async function run(action: string, data: Record<string, unknown>, message: string) {
    setBusy(true); setError(null); setDone(null)
    const r = await stockOp(action, data)
    setBusy(false); setAsk(null)
    if (!r.ok) { setError([r.error, ...shortageLines(r.detail)].join("\n")); return false }
    setDone(message); router.refresh()
    return true
  }
  const full = lines.filter(l => l.product_id && Number(l.quantity) > 0)
  const proc = kind === "exceptionnel" ? PROCEDURES.find(p => p.key === f.situation) : undefined
  const incomplete = !wh || (kind === "transfert" && (!wh2 || wh2 === wh)) || (kind !== "transfert" && !f.reason?.trim()) || (kind === "consommation" && !f.beneficiary?.trim())
    || (kind === "rebut" && (!f.justification?.trim() || !files.length)) || (kind === "exceptionnel" && (f.situation !== "aucun" || !f.direction || !files.length)) || !full.length
  async function create() {
    const reason = f.reason
    const [action, data] = ({
      transfert: ["transfert.creer", { from_warehouse_id: wh, to_warehouse_id: wh2, notes: f.notes, lines: full }],
      consommation: ["consommation.creer", { warehouse_id: wh, reason, beneficiary_type: f.beneficiary_type ?? "vehicule", beneficiary: f.beneficiary, lines: full }],
      rebut: ["rebut.creer", { warehouse_id: wh, reason, justification: f.justification, attachments: files, lines: full }],
      exceptionnel: ["exceptionnel.creer", { direction: f.direction, no_process: f.situation === "aucun", warehouse_id: wh, reason, attachments: files, lines: full }],
      retour_client: ["retour_client.creer", { invoice_id: source?.id, warehouse_id: wh, reason, lines: full.map(l => { const [il, dl] = (l.ref ?? "").split("|"); return { invoice_line_id: il, delivery_note_line_id: dl, product_id: l.product_id, quantity: l.quantity, condition: l.condition } }) }],
      retour_fournisseur: ["retour_fournisseur.creer", { order_id: source?.id, warehouse_id: wh, reason, lines: full.map(l => ({ reception_line_id: l.ref, product_id: l.product_id, quantity: l.quantity })) }],
    } as Record<Kind, [string, Record<string, unknown>]>)[kind]
    if (await run(action, data, kind === "exceptionnel" ? "Demande enregistrée. Le stock n'a pas bougé : un Admin doit la valider." : "Brouillon enregistré. Le stock n'a pas bougé : validez l'opération quand elle est exacte.")) close()
  }
  async function loadSource() {
    setError(null)
    if (kind === "retour_client") {
      const r = await stockOp<{ invoice: { id: string; number: string }; rows: { invoice_line_id: string; delivery_note_line_id: string; product_id: string; description: string; bl: string; bl_quantity: number; delivered: number; returned: number }[] }>("retour_client.preparer", { invoice_number: f.source })
      if (!r.ok) return setError(r.error)
      if (!r.data.rows.length) return setError("Aucune ligne livrée par un BL validé sur cette facture : rien à retourner.")
      setSource({ id: r.data.invoice.id, label: `Facture ${r.data.invoice.number}` })
      setLines(r.data.rows.map(x => line({ product_id: x.product_id, condition: "bon", ref: `${x.invoice_line_id}|${x.delivery_note_line_id}`, label: `${x.description}, ${x.bl} (livré ${x.delivered}, déjà retourné ${x.returned})`, max: Math.max(0, Math.min(x.bl_quantity, x.delivered - x.returned)) })))
    } else {
      const r = await stockOp<{ order: { id: string; number: string; supplier_name: string }; rows: { reception_line_id: string; product_id: string; description: string; reception: string; received: number; returned: number }[] }>("retour_fournisseur.preparer", { order_number: f.source })
      if (!r.ok) return setError(r.error)
      if (!r.data.rows.length) return setError("Aucune réception sur cette commande : rien à retourner.")
      setSource({ id: r.data.order.id, label: `Commande ${r.data.order.number}, ${r.data.order.supplier_name ?? ""}` })
      setLines(r.data.rows.map(x => line({ product_id: x.product_id, ref: x.reception_line_id, label: `${x.description}, ${x.reception} (reçu ${x.received}, déjà retourné ${x.returned})`, max: Math.max(0, x.received - x.returned) })))
    }
  }
  async function addFile(file: File) {
    setError(null)
    if (file.size > 15 * 1024 * 1024) return setError("Fichier trop volumineux (15 Mo au plus).")
    setBusy(true)
    try {
      const body = new FormData(); body.append("file", file); body.append("kind", kind)
      const res = await fetch("/api/stock/operations/piece", { method: "POST", body }), json = await res.json().catch(() => ({}))
      if (res.ok) setFiles(x => [...x, json]); else setError(json.error ?? "Fichier non enregistré")
    } catch { setError("Connexion impossible : fichier non enregistré") } finally { setBusy(false); if (fileRef.current) fileRef.current.value = "" }
  }
  const mine = ops.filter(o => o.kind === kind), list = piece && mine.some(o => o.id === piece) ? mine.filter(o => o.id === piece) : mine
  const depotSelect = (value: string, onChange: (v: string) => void, label: string) => <F label={label}><select aria-label={label} className={input} value={value} onChange={e => onChange(e.target.value)}><option value="">Choisir un dépôt…</option>{warehouses.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</select></F>

  const status = (o: Op) => o.kind === "exceptionnel" && o.status === "brouillon" ? { label: "À valider", cls: "bg-amber-50 text-amber-800" } : o.kind === "exceptionnel" && o.status === "annule" ? { label: "Refusé", cls: "bg-gray-100 text-gray-500" } : STATUS[o.status] ?? { label: o.status, cls: "" }

  const detail = (o: Op) => {
    const receiving = o.kind === "transfert" && ["in_transit", "partially_received"].includes(o.status) && can("stock.transfert")
    const payload = (close: boolean) => ({ id: o.id, close, lines: o.lines.map(l => ({ line_id: l.id, quantity: recv[l.id]?.quantity || 0, gap_reason: recv[l.id]?.gap ?? "" })) })
    const setR = (id: string, p: Partial<{ quantity: string; gap: string }>) => setRecv(x => ({ ...x, [id]: { ...(x[id] ?? { quantity: "", gap: "" }), ...p } }))
    const missing = o.lines.some(l => (l.sent ?? 0) - (l.received ?? 0) - Number(recv[l.id]?.quantity || 0) > 0)
    return (
      <div className="px-6 py-4 space-y-3 text-sm">
        <table className="w-full"><thead className="text-xs text-gray-600"><tr><th className="text-left py-1">Produit</th><th className="text-right py-1">Quantité</th>
          {o.kind === "transfert" && <><th className="text-right py-1">Expédié</th><th className="text-right py-1">Reçu</th>{receiving && <th className="text-right py-1">Reçu maintenant</th>}<th className="text-left py-1 pl-4">Motif d&apos;écart</th></>}
          {o.kind === "retour_client" && <th className="text-left py-1 pl-4">État</th>}</tr></thead>
          <tbody>{o.lines.map(l => <tr key={l.id} className="border-t border-gray-100"><td className="py-1.5">{l.product}</td><td className="text-right tabular-nums">{l.quantity.toLocaleString("fr")}</td>
            {o.kind === "transfert" && <><td className="text-right tabular-nums">{l.sent?.toLocaleString("fr")}</td><td className="text-right tabular-nums">{l.received?.toLocaleString("fr")}</td>
              {receiving && <td className="text-right"><input aria-label={`Reçu maintenant, ${l.product}`} type="number" min="0" max={(l.sent ?? 0) - (l.received ?? 0)} step="any" className="w-24 px-2 py-1 border border-gray-200 rounded text-right" value={recv[l.id]?.quantity ?? ""} onChange={e => setR(l.id, { quantity: e.target.value })} /></td>}
              <td className="pl-4">{receiving ? <input aria-label={`Motif d'écart, ${l.product}`} placeholder="Si quantité manquante" className="w-full px-2 py-1 border border-gray-200 rounded" value={recv[l.id]?.gap ?? ""} onChange={e => setR(l.id, { gap: e.target.value })} /> : l.gapReason ?? "-"}</td></>}
            {o.kind === "retour_client" && <td className="pl-4">{l.condition === "endommage" ? "Endommagé (isolé)" : "Bon état"}</td>}</tr>)}</tbody></table>
        {o.files.length > 0 && <p className="flex flex-wrap gap-3">{o.files.map((n, i) => <a key={i} className="inline-flex items-center gap-1 text-blue-700 hover:underline" target="_blank" rel="noreferrer" href={`/api/stock/operations/piece?${o.kind === "exceptionnel" ? "exceptionnel" : "rebut"}=${o.id}&n=${i}`}><Paperclip className="w-3.5 h-3.5" /> {n}</a>)}</p>}
        <p className="text-xs text-gray-500">Saisi par {o.createdBy}{o.validatedBy ? `, ${o.status === "annule" ? "refusé" : "validé"} par ${o.validatedBy}` : ""}.</p>
        {o.kind === "exceptionnel" && o.status === "brouillon" && !o.noProcess && <p className="text-amber-800">Demande faite avant la règle des procédures dédiées : refusez-la, puis refaites-la si elle reste justifiée.</p>}
        {o.kind === "exceptionnel" && o.status === "brouillon" && !!o.pending?.length && <p role="alert" className="text-amber-900 bg-amber-50 rounded-lg px-3 py-2">À vérifier avant de valider, une procédure dédiée est peut-être en cours : {o.pending.join(" ; ")}.</p>}
        {o.kind === "rebut" && o.status === "brouillon" && !o.files.length && <p className="text-amber-800">Aucun justificatif : ce brouillon ne peut pas être validé. Créez une nouvelle mise au rebut avec une photo ou un constat.</p>}
        <div className="flex flex-wrap items-center justify-end gap-2">
          {o.kind === "transfert" && o.status === "draft" && can("stock.transfert") && <>
            <Button variant="ghost" disabled={busy} onClick={() => setAsk({ title: "Annuler ce transfert ?", text: "Aucun stock n'a bougé.", ok: "Annuler le transfert", go: () => run("transfert.annuler", { id: o.id }, "Transfert annulé.") })}>Annuler le transfert</Button>
            <Button disabled={busy} onClick={() => setAsk({ title: "Expédier ce transfert ?", text: `Les quantités sortent de ${o.warehouse} et restent en transit jusqu'à leur réception à ${o.toWarehouse}.`, ok: "Expédier", go: () => run("transfert.expedier", { id: o.id }, "Transfert expédié : la marchandise est en transit.") })}>Expédier</Button></>}
          {receiving && <>
            <Button variant="secondary" disabled={busy || !missing || !o.lines.some(l => recv[l.id]?.gap?.trim())} title="Quand une partie n'arrivera pas : motif obligatoire" onClick={() => setAsk({ title: "Clôturer avec un écart ?", text: "La quantité manquante reste en transit jusqu'à la validation de l'écart par un Admin.", ok: "Clôturer avec écart", go: () => run("transfert.receptionner", payload(true), "Réception terminée, écart à valider par un Admin.") })}>Clôturer avec écart</Button>
            <Button disabled={busy || !o.lines.some(l => Number(recv[l.id]?.quantity) > 0)} onClick={() => setAsk({ title: "Enregistrer cette réception ?", text: `Les quantités saisies entrent à ${o.toWarehouse}.`, ok: "Enregistrer", go: () => run("transfert.receptionner", payload(false), "Réception du transfert enregistrée.") })}>Enregistrer la réception</Button></>}
          {o.kind === "transfert" && o.status === "gap_pending" && can("stock.valider_ecart") && <>
            <input aria-label="Justification de l'écart" className={`${input} flex-1`} placeholder="Justification de l'écart" value={note[o.id] ?? ""} onChange={e => setNote(x => ({ ...x, [o.id]: e.target.value }))} />
            <Button disabled={busy || !note[o.id]?.trim()} onClick={() => run("transfert.valider_ecart", { id: o.id, note: note[o.id] }, "Écart validé.")}>Valider l&apos;écart</Button></>}
          {o.kind !== "transfert" && o.status === "brouillon" && <>
            {/* a request for an exceptional move is never deleted: it is validated or refused, and stays in the list */}
            {canCreate && o.kind !== "exceptionnel" && <Button variant="ghost" disabled={busy} onClick={() => setAsk({ title: "Supprimer ce brouillon ?", text: "Il n'a eu aucun effet sur le stock.", ok: "Supprimer le brouillon", go: () => run("brouillon.supprimer", { kind: o.kind, id: o.id }, "Brouillon supprimé.") })}>Supprimer le brouillon</Button>}
            {o.kind === "exceptionnel" && canValidate && <>
              <input aria-label="Motif du refus" className={`${input} !w-64`} placeholder="Motif du refus" value={note[o.id] ?? ""} onChange={e => setNote(x => ({ ...x, [o.id]: e.target.value }))} />
              <Button variant="secondary" disabled={busy || !note[o.id]?.trim()} onClick={() => run("exceptionnel.refuser", { id: o.id, note: note[o.id] }, "Demande refusée. Le stock n'a pas bougé.")}>Refuser</Button></>}
            {canValidate ? <Button disabled={busy || (["rebut", "exceptionnel"].includes(o.kind) && !o.files.length)} onClick={() => setAsk({ title: "Valider cette opération ?", text: "Le stock est mis à jour et le document ne pourra plus être modifié.", ok: "Valider", go: () => run(`${o.kind}.valider`, { id: o.id }, "Opération validée, stock mis à jour. Le document attend son exemplaire signé.") })}>Valider</Button>
              : <span className="text-xs text-gray-600">Validation réservée à un Admin.</span>}</>}
          {o.kind === "retour_fournisseur" && o.status === "valide" && can("stock.retour_saisir") && <>
            <input aria-label="Référence de l'avoir fournisseur" className={`${input} !w-64`} placeholder="Référence de l'avoir fournisseur" value={note[o.id] ?? ""} onChange={e => setNote(x => ({ ...x, [o.id]: e.target.value }))} />
            <Button variant="secondary" disabled={busy || !note[o.id]?.trim()} onClick={() => run("retour_fournisseur.avoir", { id: o.id, credit_status: "recu", supplier_credit_ref: note[o.id] }, "Avoir fournisseur enregistré.")}>Avoir reçu</Button>
            <Button variant="ghost" disabled={busy} onClick={() => run("retour_fournisseur.avoir", { id: o.id, credit_status: "sans_objet" }, "Retour marqué sans avoir.")}>Sans avoir</Button></>}
        </div>
      </div>
    )
  }

  const noNumber = kind === "exceptionnel" ? "Sans référence" : "Brouillon"
  const tabCls = (on: boolean) => cn("px-3.5 py-2 text-sm font-medium rounded-lg whitespace-nowrap", on ? "bg-blue-50 text-blue-700" : "text-gray-600 hover:bg-gray-50")
  return (
    <div className="space-y-4">
      <StockTitle title="Opérations" subtitle="Ce qui reste à faire, est en cours ou attend une validation. Ce qui est déjà réalisé se lit dans les mouvements.">
        {!onTodo && canCreate && !creating && <Button onClick={() => { setDone(null); setError(null); setCreating(true) }}><Plus className="w-4 h-4" /> {cur.create}</Button>}
      </StockTitle>
      <div className="flex flex-wrap gap-1">
        <Link className={tabCls(onTodo)} href={`/${locale}/stock/operations`}>À traiter ({todoCount})</Link>
        {TABS.map(t => <Link key={t.key} className={tabCls(!onTodo && t.key === cur.key)} href={`/${locale}/stock/operations?onglet=${t.key}`}>{t.label}</Link>)}
      </div>
      {done && <p role="status" className="text-sm text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-4 py-2.5">{done}</p>}
      {!creating && error && <p role="alert" className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-4 py-2.5 whitespace-pre-line">{error}</p>}

      {creating && canCreate && (
        <section className="bg-white rounded-xl border border-gray-200 shadow-sm p-5 space-y-4">
          <div className="flex justify-between"><h2 className="font-semibold text-gray-900">{cur.create}</h2><button type="button" aria-label="Fermer" onClick={close} className="text-gray-400 hover:text-gray-700"><X className="w-5 h-5" /></button></div>
          {isReturn && !source && <form className="flex items-end gap-2 max-w-xl" onSubmit={e => { e.preventDefault(); loadSource() }}>
            <div className="flex-1"><F label={kind === "retour_client" ? "Numéro de la facture émise" : "Numéro de la commande fournisseur"}><input className={input} value={f.source ?? ""} onChange={e => set("source", e.target.value)} /></F></div>
            <Button type="submit" variant="secondary" disabled={!f.source?.trim()}>Rechercher</Button></form>}
          {(!isReturn || source) && <>
            {source && <p className="text-sm font-medium text-gray-800">{source.label}</p>}
            {kind === "exceptionnel" && <div className="space-y-2"><F label="De quoi s'agit-il ?"><select aria-label="De quoi s'agit-il ?" className={input} value={f.situation ?? ""} onChange={e => set("situation", e.target.value)}><option value="">Choisir…</option>{PROCEDURES.map(p => <option key={p.key} value={p.key}>{p.label}</option>)}<option value="aucun">Aucun de ces cas : aucune procédure ne s&apos;applique</option></select></F>
              {proc && <p role="alert" className="text-sm text-amber-900 bg-amber-50 rounded-lg px-3 py-2">{proc.how} <Link className="font-medium text-blue-700 hover:underline" href={`/${locale}/${proc.path}`}>{proc.go}</Link></p>}
              <p className="text-sm text-gray-600">Un Admin doit valider la demande. La référence est attribuée par le CRM à ce moment-là.</p></div>}
            {!proc && <>
            <div className="grid sm:grid-cols-2 gap-4">
              {kind === "exceptionnel" && <F label="Sens du mouvement"><select aria-label="Sens du mouvement" className={input} value={f.direction ?? ""} onChange={e => set("direction", e.target.value)}><option value="">Choisir…</option><option value="in">Entrée en stock</option><option value="out">Sortie de stock</option></select></F>}
              {depotSelect(wh, setWh, kind === "transfert" ? "Dépôt de départ" : kind === "retour_client" ? "Dépôt de retour" : kind === "exceptionnel" ? "Dépôt concerné" : "Dépôt de sortie")}
              {kind === "transfert" && depotSelect(wh2, setWh2, "Dépôt d'arrivée")}
              {kind === "consommation" && <><F label="Bénéficiaire"><select className={input} value={f.beneficiary_type ?? "vehicule"} onChange={e => set("beneficiary_type", e.target.value)}><option value="vehicule">Véhicule</option><option value="equipement">Équipement</option><option value="service">Service interne</option></select></F>
                <F label="Nom du véhicule, équipement ou service"><input className={input} value={f.beneficiary ?? ""} onChange={e => set("beneficiary", e.target.value)} /></F></>}
              {kind === "transfert" ? <F label="Note (facultative)"><input className={input} value={f.notes ?? ""} onChange={e => set("notes", e.target.value)} /></F> : <F label="Motif"><input className={input} value={f.reason ?? ""} onChange={e => set("reason", e.target.value)} /></F>}
              {kind === "rebut" && <div className="sm:col-span-2"><F label="Constat (cause, circonstances)"><textarea rows={2} className={input} value={f.justification ?? ""} onChange={e => set("justification", e.target.value)} /></F></div>}
            </div>
            {wh2 && wh === wh2 && <p className="text-sm text-red-700">Choisissez deux dépôts différents.</p>}
            <div className="space-y-2">
              <p className="text-sm font-medium text-gray-700">Produits</p>
              {lines.map(l => { const there = wh && l.product_id ? stock[l.product_id]?.[wh] ?? 0 : null; return (
                <div key={l.key} className="flex items-center gap-3 text-sm">
                  {isReturn ? <span className="flex-1">{l.label}</span> : <div className="flex-1"><ProductSelect label="Produit" products={products} value={l.product_id || null} onPick={p => patch(l.key, { product_id: p.id })} /></div>}
                  {kind !== "retour_client" && there != null && <span className={cn("text-xs w-32 text-right", Number(l.quantity) > there && f.direction !== "in" ? "text-red-700 font-medium" : "text-gray-500")}>{there.toLocaleString("fr")} dans ce dépôt</span>}
                  {kind === "retour_client" && <select aria-label="État" className={`${input} !w-56`} value={l.condition} onChange={e => patch(l.key, { condition: e.target.value })}><option value="bon">Bon état, remis en stock</option><option value="endommage">Endommagé, isolé</option></select>}
                  <input aria-label="Quantité" type="number" min="0" max={l.max} step="any" className={`${input} !w-28 text-right`} placeholder={l.max != null ? `max ${l.max}` : "Quantité"} value={l.quantity} onChange={e => patch(l.key, { quantity: e.target.value })} />
                  {!isReturn && <button type="button" aria-label="Retirer la ligne" className="text-gray-400 hover:text-red-600 disabled:opacity-30" disabled={lines.length === 1} onClick={() => setLines(ls => ls.filter(x => x.key !== l.key))}><X className="w-4 h-4" /></button>}
                </div>) })}
              {!isReturn && <Button variant="ghost" size="sm" onClick={() => setLines(ls => [...ls, line()])}><Plus className="w-3.5 h-3.5" /> Ajouter un produit</Button>}
            </div>
            {(kind === "rebut" || kind === "exceptionnel") && <div className="space-y-1.5 text-sm">
              <Button variant="secondary" size="sm" disabled={busy} onClick={() => fileRef.current?.click()}><Paperclip className="w-3.5 h-3.5" /> {kind === "rebut" ? "Joindre une photo ou un constat" : "Joindre le justificatif"}</Button>
              <input ref={fileRef} type="file" accept="application/pdf,image/*" className="hidden" onChange={e => { if (e.target.files?.[0]) addFile(e.target.files[0]) }} />
              {files.length ? <ul>{files.map(x => <li key={x.path} className="text-gray-700">{x.name}</li>)}</ul> : <p className="text-xs text-gray-500">Obligatoire pour la validation par un Admin.</p>}</div>}
            {error && <p role="alert" className="text-sm text-red-700 bg-red-50 rounded-lg px-3 py-2 whitespace-pre-line">{error}</p>}
            <div className="flex justify-end gap-2"><Button variant="secondary" onClick={close}>Fermer</Button><Button disabled={busy || incomplete} onClick={create}>{busy ? "Enregistrement…" : kind === "exceptionnel" ? "Envoyer pour validation" : "Enregistrer le brouillon"}</Button></div>
            </>}
          </>}
          {isReturn && !source && error && <p role="alert" className="text-sm text-red-700">{error}</p>}
        </section>
      )}

      {onTodo ? todo : <>
      {piece && list.length < mine.length && <Link className="text-sm text-blue-700 hover:underline" href={`/${locale}/stock/operations?onglet=${cur.key}`}>Toutes les opérations de ce type</Link>}
      <DataTable name={`operations-${cur.key}`} rows={list} rowKey={o => o.id} initialSort={{ key: "at", dir: "desc" }} initialExpanded={list.length === 1 ? list[0].id : undefined} empty="Aucune opération de ce type" searchPlaceholder="Référence, dépôt, tiers…" expand={detail} columns={[
        { key: "number", label: "Référence", value: o => `${o.number ?? noNumber} - ${cur.doc}`, render: o => <span><span className="font-medium text-gray-900">{o.number ?? noNumber}</span><span className="block text-xs text-gray-500">{cur.doc}</span></span> },
        { key: "at", label: "Date", type: "date", value: o => o.createdAt },
        { key: "warehouse", label: kind === "transfert" ? "Départ" : "Dépôt", type: "list", value: o => o.warehouse },
        ...(kind === "exceptionnel" ? [{ key: "sens", label: "Sens", type: "list" as const, value: (o: Op) => o.party }] : []),
        ...(kind === "transfert" ? [{ key: "to", label: "Arrivée", type: "list" as const, value: (o: Op) => o.toWarehouse }] : []),
        ...(["consommation", "retour_client", "retour_fournisseur"].includes(kind) ? [{ key: "party", label: kind === "consommation" ? "Bénéficiaire" : "Tiers", value: (o: Op) => o.party }] : []),
        { key: "products", label: "Produits", value: o => o.lines.map(l => l.product).join(", ") },
        { key: "quantity", label: "Quantité", type: "number", value: o => o.lines.reduce((s, l) => s + l.quantity, 0) },
        { key: "info", label: "Détail", value: o => o.info },
        { key: "by", label: "Saisi par", type: "list", value: o => o.createdBy },
        { key: "status", label: "Statut", type: "list", value: o => status(o).label, render: o => <span className={`px-2 py-0.5 rounded text-xs font-medium whitespace-nowrap ${status(o).cls}`}>{status(o).label}</span> },
      ]} />
      <p className="text-xs text-gray-500">Cliquez sur une ligne pour voir ses produits et les actions possibles.</p>
      </>}

      <Modal open={!!ask} onClose={() => setAsk(null)} title={ask?.title ?? ""}>
        <p className="text-sm text-gray-700">{ask?.text}</p>
        <div className="flex justify-end gap-2 mt-5"><Button variant="secondary" onClick={() => setAsk(null)}>Revenir</Button><Button disabled={busy} onClick={() => ask?.go()}>{busy ? "En cours…" : ask?.ok}</Button></div>
      </Modal>
    </div>
  )
}
