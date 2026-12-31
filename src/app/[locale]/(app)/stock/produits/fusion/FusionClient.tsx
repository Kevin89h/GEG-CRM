"use client"

import { useState, type ReactNode } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { ArrowLeftRight, Merge, Send } from "lucide-react"
import { Button } from "@/components/ui/Button"
import { DataTable, dateFr } from "@/components/ui/DataTable"
import { StockTitle } from "@/components/stock/StockNav"
import { ProductSelect, type PickProduct } from "@/components/purchase/ProductSelect"
import { depotLabel } from "@/lib/depots"

export type MergeSheet = PickProduct
/** A merge, or a request that did not become one. "-" as validator: merge made before the two-person rule (31/12/2026) */
export interface MergeRow { id: string; number: string; status: string; at: string; keepId: string; keep: string; dropId: string; drop: string; reason: string; user: string; second: string; note: string | null }
export interface MergeRequest { id: string; number: string; at: string; keepId: string; keep: string; dropId: string; drop: string; reason: string; user: string; mine: boolean }
interface Side { id: string; code: string | null; name: string; brand: string | null; reference: string | null; grade: string | null; conditionnement: string | null }
interface Cost { q: number; qv: number; c: number | null }
interface Dispo { physique: number; isole: number; en_transit: number; achats: number; reserve: number }
interface Preview {
  conservee: Side; doublon: Side; depots: { depot: string; warehouse_id: string; conservee: number; doublon: number; apres: number }[]
  disponibilite: { conservee: Dispo; doublon: Dispo }; reservations: { type: string; document: string; quantite: number }[]
  valorisation: { conservee: Cost; doublon: Cost; apres: Cost }; historique: Record<string, number>; brouillons: { devis: number; factures: number; commandes: number }
  avertissements: string[]; blocages: string[]; empreinte: string; possible: boolean
}
// tables counted by the database, in the words of the users; stock and value are already shown above
const USAGE: Record<string, string> = {
  sales_order_lines: "Lignes de devis et commandes clients", invoice_lines: "Lignes de factures", delivery_note_lines: "Lignes de bons de livraison",
  purchase_order_lines: "Lignes de commandes d'achat", purchase_reception_lines: "Lignes de réceptions", stock_moves: "Mouvements de stock", stock_cost_history: "Historique du coût moyen", stock_transfer_lines: "Lignes de transferts",
  inventory_counts: "Lignes d'inventaire", customer_return_lines: "Lignes de retours clients", supplier_return_lines: "Lignes de retours fournisseurs",
  internal_consumption_lines: "Consommations internes", stock_scrap_lines: "Mises au rebut", stock_exceptional_move_lines: "Mouvements exceptionnels",
}
const SHOWN_ABOVE = ["stock_levels", "stock_valuation", "stock_alertes_seuil"]
const n = (v: number | null | undefined) => Number(v ?? 0).toLocaleString("fr", { maximumFractionDigits: 3 })
const box = "bg-white rounded-xl border border-gray-200 px-5 py-4 text-sm"
const th = "py-2 pr-4 text-left text-xs font-semibold text-gray-600", td = "py-2 pr-4 align-top", num = "text-right tabular-nums whitespace-nowrap"

export default function FusionClient({ locale, company, currency, sheets, requests, history, seeValue, initialKeep, initialDrop }: {
  locale: string; company: string; currency: string; sheets: MergeSheet[]; requests: MergeRequest[]; history: MergeRow[]; seeValue: boolean; initialKeep: string | null; initialDrop: string | null
}) {
  const router = useRouter()
  const [keep, setKeep] = useState(initialKeep), [drop, setDrop] = useState(initialDrop)
  const [p, setP] = useState<Preview | null>(null), [reason, setReason] = useState(""), [sure, setSure] = useState(false)
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null), [done, setDone] = useState<{ text: string; keep?: string } | null>(null)
  const [req, setReq] = useState<MergeRequest | null>(null), [note, setNote] = useState("")
  const change = (k: string | null, d: string | null) => { setKeep(k); setDrop(d); setP(null); setSure(false); setError(null); setDone(null); setReq(null); setNote("") }
  async function call(body: Record<string, unknown>, k = keep, d = drop) {
    setBusy(true); setError(null)
    try {
      const res = await fetch("/api/stock/produits/fusion", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ keep: k, drop: d, ...body }) }), json = await res.json().catch(() => ({}))
      if (res.ok) return json
      setError(json.error ?? "Rien n'a été enregistré")
      if (json.code === "recapitulatif_perime") { setP(null); setSure(false) }
      if (json.code === "demande_traitee") router.refresh()
    } catch { setError("Connexion impossible : rien n'a été enregistré") } finally { setBusy(false) }
    return null
  }
  async function preview() { setDone(null); const r = await call({ preview: true }); if (r) { setP(r); setSure(false) } }
  async function examine(r: MergeRequest) { change(r.keepId, r.dropId); setReq(r); const x = await call({ preview: true }, r.keepId, r.dropId); if (x) setP(x) }
  const finish = (text: string, kept?: string) => { change(null, null); setReason(""); setDone({ text, keep: kept }); router.refresh() }
  async function ask() { const r = await call({ demande: true, reason, confirm: sure, empreinte: p!.empreinte }); if (r) finish(`Demande ${r.number} enregistrée. Rien n'est encore fusionné : un autre Admin doit la valider.`) }
  async function decide(x: MergeRequest, decision: "valider" | "refuser" | "annuler") {
    const r = await call({ demande_id: x.id, decision, note, confirm: sure, empreinte: p?.empreinte })
    if (r) finish(decision === "valider" ? `Fusion ${r.number} validée et enregistrée.` : `Demande ${r.number} ${decision === "refuser" ? "refusée" : "annulée"}. Aucune fiche n'a changé.`, decision === "valider" ? r.keep : undefined)
  }
  const link = (id: string, text: string) => <Link className="font-medium text-blue-700 hover:underline" href={`/${locale}/stock/produits/${id}`}>{text}</Link>
  const row = (label: string, a: ReactNode, b: ReactNode) => <tr className="border-t border-gray-100"><th className={`${th} !font-medium`}>{label}</th><td className={td}>{a || "-"}</td><td className={td}>{b || "-"}</td></tr>
  const money = (v: Cost) => (v.c == null || !Number(v.qv) ? "Non valorisé" : `${n(Math.round(Number(v.c)))} ${currency}`), worth = (v: Cost) => Math.round(Number(v.c ?? 0) * Number(v.qv))
  const used: [string, number][] = [], other = p ? Object.entries(p.historique).filter(([k, v]) => !SHOWN_ABOVE.includes(k) && (!USAGE[k] || !used.push([USAGE[k], v]))).reduce((t, [, v]) => t + Number(v), 0) : 0
  if (other) used.push(["Autres enregistrements", other])
  return (
    <div className="space-y-4">
      <StockTitle title="Fusionner deux fiches en double" subtitle={`${company} · demandée par un Admin, validée par un autre`} info="Une fusion n'est jamais automatique et ne relie jamais deux sociétés." />
      {done && <p role="status" className="text-sm text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-4 py-2.5">{done.text} {done.keep && link(done.keep, "Ouvrir la fiche conservée")}</p>}
      {requests.length > 0 && <section className={box} data-testid="merge-requests"><h2 className="text-lg font-semibold text-gray-900">Demandes à valider ({requests.length})</h2>
        <ul className="divide-y divide-gray-100">{requests.map(r => <li key={r.id} className="flex flex-wrap items-center gap-3 py-2.5">
          <div className="flex-1 min-w-[240px]"><p className="font-medium text-gray-900">{r.number} : {link(r.dropId, r.drop)} vers {link(r.keepId, r.keep)}</p>
            <p className="text-gray-600">Demandée par {r.mine ? "vous" : r.user} le {dateFr(r.at)}. Raison : {r.reason}</p></div>
          {r.mine && <span className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-full px-2.5 py-1">En attente d&apos;un autre Admin</span>}
          <Button size="sm" variant={r.mine ? "secondary" : undefined} disabled={busy} onClick={() => examine(r)}>{r.mine ? "Revoir" : "Examiner"}</Button></li>)}</ul></section>}
      <section className={box}>
        <h2 className="text-lg font-semibold text-gray-900 mb-2">{req ? `Demande ${req.number}` : "Nouvelle demande"}</h2>
        <div className="grid md:grid-cols-[1fr_auto_1fr] gap-3 items-end font-medium text-gray-700">
          <label data-testid="merge-keep">Fiche à conserver<ProductSelect label="Fiche à conserver" products={sheets.filter(s => s.id !== drop)} value={keep} onPick={s => change(s.id, drop)} /></label>
          <Button type="button" variant="secondary" disabled={!keep || !drop || busy} onClick={() => change(drop, keep)} title="Conserver l'autre fiche"><ArrowLeftRight className="w-4 h-4" /> Inverser</Button>
          <label data-testid="merge-drop">Fiche en double, à désactiver<ProductSelect label="Fiche en double" products={sheets.filter(s => s.id !== keep)} value={drop} onPick={s => change(keep, s.id)} /></label>
        </div>
        <div className="flex flex-wrap items-center gap-3 mt-3"><Button disabled={!keep || !drop || busy} onClick={preview}>{busy && !p ? "Lecture…" : "Voir le récapitulatif"}</Button><span className="text-gray-500">Le récapitulatif n&apos;enregistre rien.</span></div>
      </section>
      {error && <p role="alert" className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-4 py-2.5">{error}</p>}

      {p && <section className={`${box} space-y-5`} data-testid="merge-summary">
        <h2 className="text-lg font-semibold text-gray-900">Récapitulatif avant validation</h2>
        {p.blocages.length > 0 && <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-red-800"><p className="font-semibold">Fusion impossible pour le moment</p><ul className="list-disc pl-5">{p.blocages.map(b => <li key={b}>{b}</li>)}</ul></div>}
        {p.avertissements.length > 0 && <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-amber-900"><p className="font-semibold">À vérifier</p><ul className="list-disc pl-5">{p.avertissements.map(b => <li key={b}>{b}</li>)}</ul></div>}
        <div className="overflow-x-auto"><table className="w-full min-w-[560px]"><thead><tr><th className={th} /><th className={th}>Fiche conservée</th><th className={th}>Doublon, désactivé après la fusion</th></tr></thead><tbody>
          {row("Fiche", link(p.conservee.id, [p.conservee.code, p.conservee.name].filter(Boolean).join(" - ")), link(p.doublon.id, [p.doublon.code, p.doublon.name].filter(Boolean).join(" - ")))}
          {row("Marque", p.conservee.brand, p.doublon.brand)}{row("Conditionnement", p.conservee.conditionnement, p.doublon.conditionnement)}{row("Grade", p.conservee.grade, p.doublon.grade)}{row("Référence commerciale", p.conservee.reference, p.doublon.reference)}
        </tbody></table></div>
        <div><h3 className="font-semibold text-gray-900">Stock par dépôt</h3>
          {p.depots.length ? <div className="overflow-x-auto"><table className="w-full min-w-[480px]" data-testid="merge-depots"><thead><tr><th className={th}>Dépôt</th><th className={`${th} !text-right`}>Conservée</th><th className={`${th} !text-right`}>Doublon</th><th className={`${th} !text-right`}>Après la fusion</th></tr></thead>
            <tbody>{p.depots.map(d => <tr key={d.warehouse_id} className="border-t border-gray-100"><td className={td}>{depotLabel(d.depot)}</td><td className={`${td} ${num}`}>{n(d.conservee)}</td><td className={`${td} ${num}`}>{n(d.doublon)}</td><td className={`${td} ${num} font-semibold`}>{n(d.apres)}</td></tr>)}</tbody></table></div> : <p className="text-gray-600">Aucun stock sur ces deux fiches.</p>}</div>
        <div className="grid md:grid-cols-2 gap-5">
          <div><h3 className="font-semibold text-gray-900">Réservations</h3>
            <p className="text-gray-600">Conservée : {n(p.disponibilite.conservee.reserve)} · doublon : {n(p.disponibilite.doublon.reserve)} · après : <strong className="text-gray-900" data-testid="merge-reserved">{n(Number(p.disponibilite.conservee.reserve) + Number(p.disponibilite.doublon.reserve))}</strong></p>
            {p.reservations.length > 0 && <ul className="mt-1 text-gray-600">{p.reservations.map((r, i) => <li key={i}>{r.document} : {n(r.quantite)}</li>)}</ul>}
            <p className="mt-1 text-xs text-gray-500">Une réservation porte sur le stock de la société. Le dépôt se choisit à la livraison.</p></div>
          {seeValue && <div><h3 className="font-semibold text-gray-900">Coût moyen (CUMP) et valeur</h3>
            <p className="text-gray-600">Conservée : {money(p.valorisation.conservee)} · doublon : {money(p.valorisation.doublon)} · après : <strong className="text-gray-900" data-testid="merge-cump">{money(p.valorisation.apres)}</strong></p>
            <p className="text-gray-600">Valeur totale avant : {n(worth(p.valorisation.conservee) + worth(p.valorisation.doublon))} {currency}, après : {n(worth(p.valorisation.apres))} {currency}</p></div>}
        </div>
        <div><h3 className="font-semibold text-gray-900">Historique et documents du doublon</h3>
          <p className="text-gray-600">{used.length ? used.map(([k, v], i) => `${i ? k.toLowerCase() : k} : ${n(v)}`).join(", ") : "Aucun document"}. Rien n&apos;est réécrit : les documents émis et les anciens mouvements gardent la fiche d&apos;origine, reliée à la fiche conservée.
            {p.brouillons.devis + p.brouillons.factures + p.brouillons.commandes > 0 && ` Les brouillons passent à la fiche conservée (devis : ${p.brouillons.devis}, factures : ${p.brouillons.factures}, commandes : ${p.brouillons.commandes}), sans changer leurs prix.`}</p></div>
        {req && <div className="border-t border-gray-200 pt-4 space-y-3" data-testid="merge-decision">
          <p className="text-gray-700">Demandée par <strong>{req.mine ? "vous" : req.user}</strong> le {dateFr(req.at)}. Raison : {req.reason}</p>
          {req.mine ? <><p className="text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-4 py-2.5">Vous avez fait cette demande : un autre Admin doit la valider.</p>
            <Button type="button" variant="secondary" disabled={busy} onClick={() => decide(req, "annuler")}>Annuler ma demande</Button></> : <>
            {p.possible && <><label className="flex items-start gap-2 text-gray-800"><input type="checkbox" data-testid="merge-sure" className="mt-0.5" checked={sure} onChange={e => setSure(e.target.checked)} /> J&apos;ai vérifié : ces deux fiches désignent le même produit, dans le même conditionnement. Je sais que la fusion ne s&apos;annule pas.</label>
              <Button type="button" disabled={busy || !sure} onClick={() => decide(req, "valider")}><Merge className="w-4 h-4" /> {busy ? "Fusion…" : "Valider et fusionner"}</Button></>}
            <div className="flex flex-wrap items-end gap-2"><label className="flex-1 min-w-[220px] font-medium text-gray-700">Motif, en cas de refus<input data-testid="merge-note" maxLength={300} className="mt-1 w-full px-3 py-2 font-normal border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500" value={note} onChange={e => setNote(e.target.value)} /></label>
              <Button type="button" variant="secondary" disabled={busy || note.trim().length < 5} onClick={() => decide(req, "refuser")}>Refuser la demande</Button></div></>}
        </div>}
        {p.possible && !req && <form className="border-t border-gray-200 pt-4 space-y-3" onSubmit={e => { e.preventDefault(); ask() }}>
          <label className="block font-medium text-gray-700">Raison de la fusion *<input data-testid="merge-reason" maxLength={300} className="mt-1 w-full px-3 py-2 font-normal border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500" value={reason} onChange={e => setReason(e.target.value)} /></label>
          <label className="flex items-start gap-2 text-gray-800"><input type="checkbox" data-testid="merge-sure" className="mt-0.5" checked={sure} onChange={e => setSure(e.target.checked)} /> Ces deux fiches désignent le même produit, dans le même conditionnement. Je sais que la fusion ne s&apos;annule pas.</label>
          <Button type="submit" disabled={busy || !sure || reason.trim().length < 5}><Send className="w-4 h-4" /> {busy ? "Envoi…" : "Demander la fusion"}</Button>
          <p className="text-gray-500">La demande ne fusionne rien. Un autre Admin relit ce récapitulatif, puis valide ou refuse.</p>
        </form>}
      </section>}

      <section className="space-y-2"><h2 className="text-lg font-semibold text-gray-900">Historique des fusions et des demandes</h2>
        <DataTable name="fusions-de-fiches" rows={history} rowKey={r => r.id} initialSort={{ key: "at", dir: "desc" }} empty="Aucune fusion enregistrée" columns={[
          { key: "number", label: "Référence", value: r => r.number }, { key: "status", label: "Statut", type: "list", value: r => r.status, render: r => <span>{r.status}{r.note && <span className="block text-xs text-gray-500">{r.note}</span>}</span> }, { key: "at", label: "Date", type: "date", value: r => r.at },
          { key: "keep", label: "Fiche conservée", value: r => r.keep, render: r => link(r.keepId, r.keep) }, { key: "drop", label: "Fiche désactivée", value: r => r.drop, render: r => link(r.dropId, r.drop) },
          { key: "reason", label: "Raison", value: r => r.reason }, { key: "user", label: "Demandée par", type: "list", value: r => r.user }, { key: "second", label: "Traitée par", type: "list", value: r => r.second }]} /></section>
    </div>
  )
}
