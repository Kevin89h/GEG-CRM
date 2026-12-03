"use client"

import { Fragment, useState } from "react"
import { useParams, useRouter } from "next/navigation"
import { ArrowLeftRight, Wrench, Trash2, Undo2, Truck, Plus, X } from "lucide-react"
import { Button } from "@/components/ui/Button"
import { Select } from "@/components/ui/Select"
import { usePerms } from "@/components/PermissionsProvider"
import { stockOp, shortageLines } from "@/lib/stock-ops-client"
import { formatDate } from "@/lib/utils"

export interface OpLine {
  id: string; productId: string; product: string; quantity: number
  sent?: number; received?: number; gapReason?: string | null; condition?: string
}
export interface Op {
  id: string; kind: "transfert" | "consommation" | "rebut" | "retour_client" | "retour_fournisseur"
  number: string | null; status: string; warehouse: string; toWarehouse?: string
  createdBy: string; createdAt: string; validatedBy: string | null; info: string; lines: OpLine[]
}
interface Props {
  tab: string
  warehouses: { id: string; name: string }[]
  products: { id: string; name: string; code: string | null }[]
  ops: Op[]
  limit: number
}

const TABS = [
  { key: "transferts", kind: "transfert", label: "Transferts", icon: ArrowLeftRight },
  { key: "consommations", kind: "consommation", label: "Consommation interne", icon: Wrench },
  { key: "rebut", kind: "rebut", label: "Mise au rebut", icon: Trash2 },
  { key: "retours_client", kind: "retour_client", label: "Retours clients", icon: Undo2 },
  { key: "retours_fournisseur", kind: "retour_fournisseur", label: "Retours fournisseurs", icon: Truck },
] as const

const STATUS: Record<string, { label: string; cls: string }> = {
  draft: { label: "Brouillon", cls: "bg-gray-100 text-gray-600" },
  brouillon: { label: "Brouillon", cls: "bg-gray-100 text-gray-600" },
  in_transit: { label: "En transit", cls: "bg-blue-50 text-blue-700" },
  partially_received: { label: "Reçu en partie", cls: "bg-blue-50 text-blue-700" },
  gap_pending: { label: "Écart à valider", cls: "bg-amber-50 text-amber-700" },
  received: { label: "Reçu", cls: "bg-emerald-50 text-emerald-700" },
  closed: { label: "Clôturé (écart validé)", cls: "bg-emerald-50 text-emerald-700" },
  valide: { label: "Validé", cls: "bg-emerald-50 text-emerald-700" },
  cancelled: { label: "Annulé", cls: "bg-gray-100 text-gray-400" },
  annule: { label: "Annulé", cls: "bg-gray-100 text-gray-400" },
}

const input = "w-full px-3 py-2 text-sm border border-gray-200 rounded-lg"

type DraftLine = { product_id: string; quantity: string; condition?: string; ref?: string; label?: string; max?: number }

/** Lines editor: product + quantity (free choice from the catalogue). */
function LinesEditor({ products, lines, setLines }: { products: Props["products"]; lines: DraftLine[]; setLines: (l: DraftLine[]) => void }) {
  const opts = [{ value: "", label: "Choisir un produit…" }, ...products.map(p => ({ value: p.id, label: `${p.code ? p.code + " — " : ""}${p.name}` }))]
  return (
    <div className="space-y-2">
      {lines.map((l, i) => (
        <div key={i} className="flex gap-2 items-center">
          <select className={input} value={l.product_id} onChange={e => setLines(lines.map((x, j) => j === i ? { ...x, product_id: e.target.value } : x))}>
            {opts.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
          <input type="number" min="0" step="any" className="w-28 px-2 py-2 text-sm border border-gray-200 rounded-lg text-right" placeholder="Qté"
            value={l.quantity} onChange={e => setLines(lines.map((x, j) => j === i ? { ...x, quantity: e.target.value } : x))} />
          <button type="button" className="p-2 text-gray-400 hover:text-red-600" onClick={() => setLines(lines.filter((_, j) => j !== i))}><X className="w-4 h-4" /></button>
        </div>
      ))}
      <Button type="button" variant="ghost" size="sm" onClick={() => setLines([...lines, { product_id: "", quantity: "" }])}><Plus className="w-3.5 h-3.5 inline mr-1" />Ajouter une ligne</Button>
    </div>
  )
}

export default function OperationsClient({ tab, warehouses, products, ops, limit }: Props) {
  const router = useRouter()
  const { locale } = useParams() as { locale: string }
  const { can } = usePerms()
  const current = TABS.find(t => t.key === tab) ?? TABS[0]
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [open, setOpen] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)

  // formulaire de création (commun)
  const [wh, setWh] = useState(warehouses[0]?.id ?? "")
  const [wh2, setWh2] = useState(warehouses[1]?.id ?? "")
  const [lines, setLines] = useState<DraftLine[]>([{ product_id: "", quantity: "" }])
  const [f, setF] = useState<Record<string, string>>({})
  const setField = (k: string, v: string) => setF(x => ({ ...x, [k]: v }))
  // retours : lignes proposées à partir de la facture / de la commande
  const [source, setSource] = useState<{ id: string; label: string } | null>(null)

  // réception de transfert / écart
  const [recv, setRecv] = useState<Record<string, { quantity: string; gap_reason: string }>>({})
  const [note, setNote] = useState("")

  const canCreate = {
    transfert: can("stock.transfert"), consommation: can("stock.mouvement_manuel"), rebut: can("stock.retour_saisir"),
    retour_client: can("stock.retour_saisir"), retour_fournisseur: can("stock.retour_saisir"),
  }[current.kind]
  const canValidate = current.kind === "consommation" ? can("stock.mouvement_manuel") : can("stock.retour_valider")
  const whOpts = warehouses.map(w => ({ value: w.id, label: w.name }))

  function reset() { setCreating(false); setLines([{ product_id: "", quantity: "" }]); setF({}); setSource(null); setError(null) }
  async function run(action: string, data: Record<string, unknown>, confirmText?: string) {
    if (confirmText && !window.confirm(confirmText)) return false
    setBusy(true); setError(null)
    const r = await stockOp(action, data)
    setBusy(false)
    if (!r.ok) { setError([r.error, ...shortageLines(r.detail)].join("\n")); return false }
    router.refresh(); return r.data
  }
  const cleanLines = () => lines.filter(l => l.product_id && Number(l.quantity) > 0)

  async function create() {
    const L = cleanLines()
    let ok: unknown = false
    if (current.kind === "transfert") ok = await run("transfert.creer", { from_warehouse_id: wh, to_warehouse_id: wh2, notes: f.notes, lines: L })
    if (current.kind === "consommation") ok = await run("consommation.creer", { warehouse_id: wh, reason: f.reason, beneficiary_type: f.beneficiary_type ?? "vehicule", beneficiary: f.beneficiary, lines: L })
    if (current.kind === "rebut") ok = await run("rebut.creer", { warehouse_id: wh, reason: f.reason, justification: f.justification, lines: L })
    if (current.kind === "retour_client") ok = await run("retour_client.creer", {
      invoice_id: source?.id, warehouse_id: wh, reason: f.reason,
      lines: L.map(l => { const [il, dl] = (l.ref ?? "").split("|"); return { invoice_line_id: il, delivery_note_line_id: dl, product_id: l.product_id, quantity: l.quantity, condition: l.condition } }),
    })
    if (current.kind === "retour_fournisseur") ok = await run("retour_fournisseur.creer", {
      order_id: source?.id, warehouse_id: wh, reason: f.reason, lines: L.map(l => ({ reception_line_id: l.ref, product_id: l.product_id, quantity: l.quantity })),
    })
    if (ok) reset()
  }

  async function loadSource() {
    setError(null)
    if (current.kind === "retour_client") {
      const r = await stockOp<{ invoice: { id: string; number: string }; rows: { invoice_line_id: string; delivery_note_line_id: string; product_id: string; description: string; bl: string; bl_quantity: number; delivered: number; returned: number }[] }>("retour_client.preparer", { invoice_number: f.source })
      if (!r.ok) return setError(r.error)
      setSource({ id: r.data.invoice.id, label: `Facture ${r.data.invoice.number}` })
      setLines(r.data.rows.map(x => ({ product_id: x.product_id, quantity: "", condition: "bon", ref: `${x.invoice_line_id}|${x.delivery_note_line_id}`,
        label: `${x.description} — ${x.bl} (livré ${x.delivered}, BL ${x.bl_quantity}, déjà retourné ${x.returned})`, max: Math.max(0, Math.min(x.bl_quantity, x.delivered - x.returned)) })))
      if (!r.data.rows.length) setError("Aucune ligne livrée par un BL validé sur cette facture : rien à retourner.")
    } else {
      const r = await stockOp<{ order: { id: string; number: string; supplier_name: string }; rows: { reception_line_id: string; product_id: string; description: string; reception: string; received: number; returned: number }[] }>("retour_fournisseur.preparer", { order_number: f.source })
      if (!r.ok) return setError(r.error)
      setSource({ id: r.data.order.id, label: `Commande ${r.data.order.number} — ${r.data.order.supplier_name ?? ""}` })
      setLines(r.data.rows.map(x => ({ product_id: x.product_id, quantity: "", ref: x.reception_line_id,
        label: `${x.description} — ${x.reception} (reçu ${x.received}, déjà retourné ${x.returned})`, max: Math.max(0, x.received - x.returned) })))
      if (!r.data.rows.length) setError("Aucune réception sur cette commande : rien à retourner.")
    }
  }

  const list = ops.filter(o => o.kind === current.kind)
  const kindParam = { consommation: "consommation", rebut: "rebut", retour_client: "retour_client", retour_fournisseur: "retour_fournisseur", transfert: "" }[current.kind]
  const validateAction = { consommation: "consommation.valider", rebut: "rebut.valider", retour_client: "retour_client.valider", retour_fournisseur: "retour_fournisseur.valider", transfert: "" }[current.kind]
  const isReturn = current.kind === "retour_client" || current.kind === "retour_fournisseur"

  return (
    <div className="max-w-6xl mx-auto space-y-5">
      <div>
        <h1 className="text-xl font-bold text-gray-900">Opérations de stock</h1>
        <p className="text-sm text-gray-500 mt-0.5">Un brouillon ne touche pas au stock. À la validation, la base contrôle tout (stock disponible, quantités livrées ou reçues, droits) : soit tout est enregistré, soit rien.</p>
      </div>
      <div className="flex flex-wrap gap-1 border-b border-gray-200">
        {TABS.map(t => (
          <button key={t.key} onClick={() => { reset(); router.push(`/${locale}/stock/operations?onglet=${t.key}`) }}
            className={`flex items-center gap-1.5 px-3 py-2 text-sm border-b-2 -mb-px ${t.key === current.key ? "border-blue-600 text-blue-700 font-medium" : "border-transparent text-gray-500 hover:text-gray-800"}`}>
            <t.icon className="w-4 h-4" />{t.label}
          </button>
        ))}
      </div>

      {canCreate && !creating && <Button onClick={() => setCreating(true)}><Plus className="w-4 h-4 inline mr-1" />Nouveau</Button>}
      {creating && (
        <div className="bg-white rounded-xl border border-gray-100 shadow-sm p-5 space-y-4">
          <div className="flex justify-between"><h2 className="font-semibold text-gray-800">Nouveau brouillon — {current.label}</h2>
            <button onClick={reset} className="text-gray-400 hover:text-gray-700"><X className="w-4 h-4" /></button></div>

          {isReturn && !source && (
            <div className="flex gap-2 items-end">
              <div className="flex-1"><label className="block text-sm font-medium text-gray-700 mb-1">{current.kind === "retour_client" ? "Numéro de la facture émise" : "Numéro de la commande fournisseur"}</label>
                <input className={input} value={f.source ?? ""} onChange={e => setField("source", e.target.value)} /></div>
              <Button variant="secondary" disabled={!f.source} onClick={loadSource}>Rechercher</Button>
            </div>
          )}
          {(!isReturn || source) && <>
            {source && <p className="text-sm text-gray-600">{source.label}</p>}
            <div className="grid grid-cols-2 gap-3">
              <Select label={current.kind === "transfert" ? "Dépôt de départ" : isReturn ? (current.kind === "retour_client" ? "Dépôt de retour (choix manuel)" : "Dépôt de sortie") : "Dépôt"} value={wh} onChange={e => setWh(e.target.value)} options={whOpts} />
              {current.kind === "transfert" && <Select label="Dépôt d'arrivée" value={wh2} onChange={e => setWh2(e.target.value)} options={whOpts} />}
              {current.kind === "consommation" && <Select label="Bénéficiaire" value={f.beneficiary_type ?? "vehicule"} onChange={e => setField("beneficiary_type", e.target.value)}
                options={[{ value: "vehicule", label: "Véhicule" }, { value: "equipement", label: "Équipement" }, { value: "service", label: "Service interne" }]} />}
            </div>
            {current.kind === "consommation" && <input className={input} placeholder="Véhicule / équipement / service concerné" value={f.beneficiary ?? ""} onChange={e => setField("beneficiary", e.target.value)} />}
            {current.kind !== "transfert" && <input className={input} placeholder="Motif" value={f.reason ?? ""} onChange={e => setField("reason", e.target.value)} />}
            {current.kind === "rebut" && <textarea className={input} rows={2} placeholder="Justification (constat, cause). Joignez photos et PV au registre des documents après validation." value={f.justification ?? ""} onChange={e => setField("justification", e.target.value)} />}
            {current.kind === "transfert" && <input className={input} placeholder="Note (facultatif)" value={f.notes ?? ""} onChange={e => setField("notes", e.target.value)} />}

            {isReturn ? (
              <div className="border border-gray-100 rounded-lg divide-y">
                {lines.map((l, i) => (
                  <div key={i} className="flex items-center gap-2 px-3 py-2 text-sm">
                    <span className="flex-1">{l.label}</span>
                    {current.kind === "retour_client" && (
                      <select className="px-2 py-1 border border-gray-200 rounded" value={l.condition} onChange={e => setLines(lines.map((x, j) => j === i ? { ...x, condition: e.target.value } : x))}>
                        <option value="bon">Bon état (remis en stock)</option><option value="endommage">Endommagé (isolé)</option>
                      </select>)}
                    <input type="number" min="0" max={l.max} step="any" className="w-24 px-2 py-1 border border-gray-200 rounded text-right" placeholder={`max ${l.max}`}
                      value={l.quantity} onChange={e => setLines(lines.map((x, j) => j === i ? { ...x, quantity: e.target.value } : x))} />
                  </div>
                ))}
              </div>
            ) : <LinesEditor products={products} lines={lines} setLines={setLines} />}
            {error && <p className="text-sm text-red-600 whitespace-pre-line">{error}</p>}
            <div className="flex justify-end"><Button disabled={busy || !cleanLines().length} onClick={create}>Enregistrer le brouillon</Button></div>
          </>}
          {isReturn && !source && error && <p className="text-sm text-red-600">{error}</p>}
        </div>
      )}
      {!creating && error && <p className="text-sm text-red-600 whitespace-pre-line">{error}</p>}

      <div className="bg-white rounded-xl border border-gray-100 shadow-sm overflow-hidden">
        <table className="w-full text-sm">
          <thead className="bg-gray-50 text-gray-500 text-xs uppercase"><tr>
            <th className="text-left px-4 py-2">N°</th><th className="text-left px-4 py-2">Dépôt</th><th className="text-left px-4 py-2">Détail</th>
            <th className="text-left px-4 py-2">Créé</th><th className="text-left px-4 py-2">Statut</th>
          </tr></thead>
          <tbody className="divide-y divide-gray-50">
            {list.length === 0 && <tr><td colSpan={5} className="px-4 py-6 text-center text-gray-400">Aucune opération</td></tr>}
            {list.map(o => (
              <Fragment key={o.id}>
                <tr className="hover:bg-gray-50 cursor-pointer" onClick={() => { setOpen(open === o.id ? null : o.id); setRecv({}); setNote(""); setError(null) }}>
                  <td className="px-4 py-2 font-medium">{o.number ?? "Brouillon"}</td>
                  <td className="px-4 py-2">{o.warehouse}{o.toWarehouse ? ` → ${o.toWarehouse}` : ""}</td>
                  <td className="px-4 py-2 text-gray-600">{o.lines.length} ligne(s){o.info ? ` — ${o.info}` : ""}</td>
                  <td className="px-4 py-2">{formatDate(o.createdAt)} — {o.createdBy}</td>
                  <td className="px-4 py-2"><span className={`px-2 py-0.5 rounded-full text-xs ${STATUS[o.status]?.cls}`}>{STATUS[o.status]?.label ?? o.status}</span></td>
                </tr>
                {open === o.id && (
                  <tr><td colSpan={5} className="bg-gray-50/60 px-6 py-4 space-y-3">
                    <table className="w-full text-sm">
                      <thead className="text-gray-500 text-xs"><tr>
                        <th className="text-left py-1">Produit</th><th className="text-right py-1">Quantité</th>
                        {o.kind === "transfert" && <><th className="text-right py-1">Expédié</th><th className="text-right py-1">Reçu</th>
                          {(o.status === "in_transit" || o.status === "partially_received") && can("stock.transfert") && <th className="text-right py-1">Reçu maintenant</th>}
                          <th className="text-left py-1 pl-3">Motif d&apos;écart</th></>}
                        {o.kind === "retour_client" && <th className="text-left py-1 pl-3">État</th>}
                      </tr></thead>
                      <tbody>
                        {o.lines.map(l => (
                          <tr key={l.id}>
                            <td className="py-1">{l.product}</td><td className="py-1 text-right">{l.quantity}</td>
                            {o.kind === "transfert" && <><td className="py-1 text-right">{l.sent}</td><td className="py-1 text-right">{l.received}</td>
                              {(o.status === "in_transit" || o.status === "partially_received") && can("stock.transfert") &&
                                <td className="py-1 text-right"><input type="number" min="0" step="any" className="w-24 px-2 py-1 border border-gray-200 rounded text-right"
                                  value={recv[l.id]?.quantity ?? ""} onChange={e => setRecv(x => ({ ...x, [l.id]: { gap_reason: x[l.id]?.gap_reason ?? "", quantity: e.target.value } }))} /></td>}
                              <td className="py-1 pl-3">{(o.status === "in_transit" || o.status === "partially_received") && can("stock.transfert")
                                ? <input className="w-full px-2 py-1 border border-gray-200 rounded" placeholder="Si écart" value={recv[l.id]?.gap_reason ?? ""}
                                    onChange={e => setRecv(x => ({ ...x, [l.id]: { quantity: x[l.id]?.quantity ?? "", gap_reason: e.target.value } }))} />
                                : l.gapReason ?? ""}</td></>}
                            {o.kind === "retour_client" && <td className="py-1 pl-3">{l.condition === "endommage" ? "Endommagé (isolé)" : "Bon état"}</td>}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    {error && <p className="text-sm text-red-600 whitespace-pre-line">{error}</p>}
                    <div className="flex flex-wrap gap-2 justify-end">
                      {o.kind === "transfert" && o.status === "draft" && can("stock.transfert") && <>
                        <Button variant="ghost" disabled={busy} onClick={() => run("transfert.annuler", { id: o.id }, "Annuler ce transfert ? (aucun stock n'a bougé)")}>Annuler</Button>
                        <Button disabled={busy} onClick={() => run("transfert.expedier", { id: o.id }, `Expédier ? Les quantités sortent de ${o.warehouse} et passent en transit.`)}>Expédier</Button>
                      </>}
                      {o.kind === "transfert" && (o.status === "in_transit" || o.status === "partially_received") && can("stock.transfert") && <>
                        <Button variant="secondary" disabled={busy} onClick={() => run("transfert.receptionner", { id: o.id, lines: o.lines.map(l => ({ line_id: l.id, quantity: recv[l.id]?.quantity || 0, gap_reason: recv[l.id]?.gap_reason })) })}>Enregistrer la réception</Button>
                        <Button variant="danger" disabled={busy} onClick={() => run("transfert.receptionner", { id: o.id, close: true, lines: o.lines.map(l => ({ line_id: l.id, quantity: recv[l.id]?.quantity || 0, gap_reason: recv[l.id]?.gap_reason })) },
                          "Clôturer la réception avec un écart ? L'écart devra être validé par un Admin.")}>Réceptionner et clôturer (écart)</Button>
                      </>}
                      {o.kind === "transfert" && o.status === "gap_pending" && can("stock.valider_ecart") && <>
                        <input className="flex-1 px-3 py-2 text-sm border border-gray-200 rounded-lg" placeholder="Justification de l'écart" value={note} onChange={e => setNote(e.target.value)} />
                        <Button disabled={busy || !note.trim()} onClick={() => run("transfert.valider_ecart", { id: o.id, note })}>Valider l&apos;écart</Button>
                      </>}
                      {o.kind !== "transfert" && o.status === "brouillon" && <>
                        {canCreate && <Button variant="ghost" disabled={busy} onClick={() => run("brouillon.supprimer", { kind: kindParam, id: o.id }, "Supprimer ce brouillon ?")}>Supprimer le brouillon</Button>}
                        {canValidate && <Button disabled={busy} onClick={() => run(validateAction, { id: o.id }, "Valider ? Le stock sera mis à jour et le document ne pourra plus être modifié.")}>Valider</Button>}
                      </>}
                      {o.kind === "retour_fournisseur" && o.status === "valide" && can("stock.retour_saisir") && <>
                        <input className="px-3 py-2 text-sm border border-gray-200 rounded-lg" placeholder="Réf. avoir fournisseur" value={note} onChange={e => setNote(e.target.value)} />
                        <Button variant="secondary" disabled={busy} onClick={() => run("retour_fournisseur.avoir", { id: o.id, credit_status: "recu", supplier_credit_ref: note })}>Avoir reçu</Button>
                        <Button variant="ghost" disabled={busy} onClick={() => run("retour_fournisseur.avoir", { id: o.id, credit_status: "sans_objet" })}>Sans avoir</Button>
                      </>}
                    </div>
                  </td></tr>
                )}
              </Fragment>
            ))}
          </tbody>
        </table>
        {list.length >= limit && <p className="px-4 py-2 text-xs text-gray-400">Les {limit} plus récentes sont affichées.</p>}
      </div>
    </div>
  )
}
