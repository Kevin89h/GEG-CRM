"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { AlertTriangle, Plus, X } from "lucide-react"
import { Button } from "@/components/ui/Button"
import { Modal } from "@/components/ui/Modal"
import { formatCurrency } from "@/lib/utils"
import { depotLabel } from "@/lib/depots"
import { COST_TYPES, EXCLUDED_COSTS, costLabel } from "@/lib/purchase"
import type { OrderView } from "@/app/[locale]/(app)/achats/[id]/AchatDetailClient"
import { L } from "./PurchaseForm"

const field = "w-full px-2.5 py-1.5 text-sm border border-gray-200 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
const n = (v: number) => v.toLocaleString("fr", { maximumFractionDigits: 3 })
export interface CostLine { product: string; reception: string; quantity: number; cost_before: number | null; cost_after: number; held: number; returned: number; out: number; gap_held: number | null; gap_out: number | null; cump_before: number | null; cump_after: number | null; warehouse?: string | null; methode?: "cump" | "reception_non_suivie" }
/** Real quantities by warehouse, when the costs were computed: never to be confused with the share used for the cost. */
export interface PhysicalStock { product_id: string; product: string; total: number; depots: { name: string; quantity: number }[] }
interface Result { lines: CostLine[]; physical: PhysicalStock[]; gap_held: number; gap_out: number; remaining: number; unknown_cost: boolean }
interface Fee { key: string; id?: string; type: string; label: string; currency: string; before: number | null; amount: string; ref: string; by?: string }

/** Table shared by the preview and by the record kept after the finalisation. */
export function CostLines({ lines, physical, currency }: { lines: CostLine[]; physical: PhysicalStock[] | null; currency: string }) {
  const m = (v: number | null) => (v == null ? "-" : formatCurrency(v, currency))
  const old = lines.some(l => !l.methode), untracked = lines.some(l => l.methode === "reception_non_suivie")
  return (
    <div className="space-y-3">
    {physical && physical.length > 0 && <div className="rounded-lg border border-gray-200"><h4 className="px-3 py-2 text-sm font-semibold text-gray-900 bg-gray-50 rounded-t-lg">Stock physique, tous achats confondus</h4>
      <ul className="px-3 py-2 text-sm space-y-1">{physical.map(p => <li key={p.product_id} className="flex flex-wrap justify-between gap-2"><span>{p.product}</span><span className="tabular-nums">{p.depots.length ? p.depots.map(d => `${depotLabel(d.name)} : ${n(d.quantity)}`).join(" · ") : "Aucun dépôt"} · <strong>total {n(p.total)}</strong></span></li>)}</ul></div>}
    <h4 className="px-3 text-sm font-semibold text-gray-900">Répartition pour le calcul du coût moyen</h4>
    <p className="px-3 text-xs text-gray-600">{old ? "Finalisation faite avec l'ancienne convention : les premières réceptions étaient supposées encore en stock. Ces quantités ne disent pas dans quel dépôt se trouve la marchandise ; l'enregistrement est conservé tel quel."
      : "Une sortie se fait au coût moyen du produit, tous dépôts confondus. Elle prélève donc une part de chaque réception, selon son poids dans le stock. D'où des quantités à virgule : c'est une part de calcul, pas un comptage."}{untracked && " Réception antérieure au suivi des coûts : sa part restante est une hypothèse, plafonnée au stock sans coût."}</p>
    <div className="overflow-x-auto"><table className="w-full text-sm min-w-[860px]">
      <thead><tr className="bg-gray-50 text-xs text-gray-600"><th className="text-left px-3 py-2">Produit reçu</th><th className="text-right px-3 py-2">Reçu</th><th className="text-right px-3 py-2">Coût unitaire</th><th className="text-right px-3 py-2">Part restante (calcul)</th><th className="text-right px-3 py-2">Coût moyen (CUMP)</th><th className="text-right px-3 py-2">Part sortie (calcul)</th></tr></thead>
      <tbody className="divide-y divide-gray-100">{lines.map((l, i) => (
        <tr key={i} className="align-top"><td className="px-3 py-2">{l.product}<span className="block text-xs text-gray-500">{l.reception}{l.warehouse && `, reçu à ${depotLabel(l.warehouse)}`}{l.returned > 0 && `, ${n(l.returned)} rendu(s) au fournisseur`}</span></td>
          <td className="px-3 py-2 text-right tabular-nums">{n(l.quantity)}</td>
          <td className="px-3 py-2 text-right tabular-nums whitespace-nowrap"><span className="text-gray-500">{m(l.cost_before)}</span><span className="block font-semibold">→ {m(l.cost_after)}</span></td>
          <td className="px-3 py-2 text-right tabular-nums whitespace-nowrap">{n(l.held)}<span className="block text-xs text-gray-500">écart {m(l.gap_held)}</span></td>
          <td className="px-3 py-2 text-right tabular-nums whitespace-nowrap"><span className="text-gray-500">{m(l.cump_before)}</span><span className="block font-semibold">→ {m(l.cump_after)}</span></td>
          <td className={`px-3 py-2 text-right tabular-nums whitespace-nowrap ${l.out > 0 ? "text-amber-800" : ""}`}>{n(l.out)}{l.out > 0 && <span className="block text-xs">écart {m(l.gap_out)}, non repris</span>}</td></tr>))}</tbody>
    </table></div></div>
  )
}

/** AR-6: the final invoices are in. Entry of the final amounts, preview computed by the database, then confirmation. */
export function FinalCostsModal({ o, onClose, onDone }: { o: OrderView; onClose: () => void; onDone: (t: string) => void }) {
  const router = useRouter()
  const [goods, setGoods] = useState({ amount: String(Math.round(o.amounts!.net * 100) / 100), ref: "" })
  const [fees, setFees] = useState<Fee[]>(() => o.costs.map(c => ({ key: c.id, id: c.id, type: c.type, label: c.label || costLabel(c.type), currency: c.currency, before: c.amount, amount: String(c.amount), ref: "", by: `facturé par ${c.bySupplier ? "le fournisseur" : "un tiers"}${EXCLUDED_COSTS.includes(c.type) ? ", exclu du coût" : ""}` })))
  const [note, setNote] = useState("")
  const [partial, setPartial] = useState(false)
  const [preview, setPreview] = useState<Result | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const remaining = o.lines.filter(l => !l.service).reduce((s, l) => s + Math.max(0, l.ordered - l.received), 0)
  const set = (key: string, p: Partial<Fee>) => setFees(fs => fs.map(f => (f.key === key ? { ...f, ...p } : f)))
  const num = (s: string) => (s.trim() === "" ? null : Number(s.replace(",", ".")))

  async function send(write: boolean) {
    if (write && !note.trim()) return setError("Indiquez le justificatif : factures définitives reçues, avec leur référence")
    if (write && remaining > 0 && !partial) return setError(`Il reste ${n(remaining)} unité(s) à recevoir : cochez la confirmation pour finaliser maintenant`)
    setBusy(true); setError(null)
    const res = await fetch(`/api/achats/${o.id}/finaliser`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({
      preview: !write, note, partial, goods: { amount: num(goods.amount), invoice_ref: goods.ref },
      costs: fees.map(f => ({ id: f.id, type: f.type, label: f.label, currency: f.currency, amount: num(f.amount), invoice_ref: f.ref })) }) }).catch(() => null)
    const json = await res?.json().catch(() => ({}))
    setBusy(false)
    if (!res?.ok) return setError(json?.error ?? "Connexion impossible : rien n'a été enregistré")
    if (!write) return setPreview(json)
    onDone("Coûts définitifs enregistrés. Le coût moyen du stock encore détenu est à jour ; les sorties passées n'ont pas été modifiées."); router.refresh()
  }
  const m = (v: number) => formatCurrency(v, o.companyCurrency)
  const noInvoice = [{ label: "marchandises", amount: goods.amount, ref: goods.ref }, ...fees].filter(x => (num(x.amount) ?? 0) > 0 && !x.ref.trim()).map(x => x.label)
  return (
    <Modal open onClose={busy ? () => {} : onClose} title={`Finaliser les coûts de ${o.number}`} className="max-w-5xl">
      {error && <p role="alert" className="flex gap-2 mb-4 p-3 rounded-lg bg-red-50 text-red-700 text-sm"><AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />{error}</p>}
      {!preview ? (
        <div className="space-y-4 text-sm">
          <p className="text-gray-600">Reportez les montants des factures définitives. Les montants provisoires sont conservés. Un frais finalement non facturé se met à 0.</p>
          <div className="overflow-x-auto"><table className="w-full min-w-[720px]">
            <thead><tr className="text-xs text-gray-500 text-left"><th className="pb-2 font-medium">Élément</th><th className="pb-2 pl-3 font-medium text-right">Montant provisoire</th><th className="pb-2 pl-3 font-medium w-44">Montant définitif HT *</th><th className="pb-2 pl-3 font-medium w-52">N° de la facture</th><th className="w-8" /></tr></thead>
            <tbody>
              <tr><td className="py-1.5 font-medium text-gray-900">Marchandises, remise déduite{o.amounts!.services > 0 && <span className="block text-xs font-normal text-gray-500">sans les consommables et prestations ({formatCurrency(o.amounts!.services, o.currency)}), hors stock</span>}</td><td className="py-1.5 pl-3 text-right tabular-nums">{formatCurrency(o.amounts!.net, o.currency)}</td>
                <td className="py-1.5 pl-3"><input aria-label="Montant définitif des marchandises" type="number" min="0" step="any" className={field + " text-right"} value={goods.amount} onChange={e => setGoods({ ...goods, amount: e.target.value })} /></td>
                <td className="py-1.5 pl-3"><input aria-label="Facture des marchandises" className={field} value={goods.ref} onChange={e => setGoods({ ...goods, ref: e.target.value })} /></td><td /></tr>
              {fees.map(f => <tr key={f.key}>
                <td className="py-1.5">{f.id ? <>{f.label}<span className="block text-xs text-gray-500">{f.by}</span></> : <span className="flex gap-2">
                  <select aria-label="Nature du frais ajouté" className={field} value={f.type} onChange={e => set(f.key, { type: e.target.value, label: costLabel(e.target.value) })}>{COST_TYPES.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}</select>
                  <select aria-label="Devise du frais ajouté" className={field + " !w-24"} value={f.currency} onChange={e => set(f.key, { currency: e.target.value })}>{["GNF", "USD", "EUR", "XOF"].map(c => <option key={c}>{c}</option>)}</select></span>}</td>
                <td className="py-1.5 pl-3 text-right tabular-nums">{f.before == null ? "Non prévu" : formatCurrency(f.before, f.currency)}</td>
                <td className="py-1.5 pl-3"><input aria-label={`Montant définitif : ${f.label}`} type="number" min="0" step="any" className={field + " text-right"} value={f.amount} onChange={e => set(f.key, { amount: e.target.value })} /></td>
                <td className="py-1.5 pl-3"><input aria-label={`Facture : ${f.label}`} className={field} value={f.ref} onChange={e => set(f.key, { ref: e.target.value })} /></td>
                <td className="py-1.5 pl-1">{!f.id && <button type="button" aria-label="Retirer le frais ajouté" className="p-1 text-gray-400 hover:text-red-600" onClick={() => setFees(fs => fs.filter(x => x.key !== f.key))}><X className="w-4 h-4" /></button>}</td></tr>)}
            </tbody></table></div>
          <Button type="button" variant="secondary" size="sm" onClick={() => setFees(fs => [...fs, { key: crypto.randomUUID(), type: "transport_maritime", label: costLabel("transport_maritime"), currency: o.currency, before: null, amount: "", ref: "" }])}><Plus className="w-3.5 h-3.5" /> Ajouter un frais non prévu</Button>
          <div className="flex justify-end gap-2"><Button variant="secondary" onClick={onClose}>Fermer</Button><Button disabled={busy} onClick={() => send(false)}>{busy ? "Calcul…" : "Voir l'effet avant d'enregistrer"}</Button></div>
        </div>
      ) : (
        <div className="space-y-4 text-sm">
          <p className="text-gray-600">Aperçu : rien n&apos;est encore enregistré.</p>
          <CostLines lines={preview.lines} physical={preview.physical} currency={o.companyCurrency} />
          <div className="grid sm:grid-cols-2 gap-3">
            <p className="p-3 rounded-lg bg-blue-50 text-blue-900">Stock encore détenu : valeur ajustée de <strong>{m(preview.gap_held)}</strong>.</p>
            {preview.lines.some(l => l.out > 0) ? <p className="p-3 rounded-lg bg-amber-50 text-amber-900">Marchandises déjà sorties : écart de <strong>{m(preview.gap_out)}</strong>, noté mais non comptabilisé. Traitement à confirmer avec le comptable.</p> : <p className="p-3 rounded-lg bg-gray-50 text-gray-700">Aucune marchandise de cette commande n&apos;est déjà sortie.</p>}
          </div>
          {noInvoice.length > 0 && <p className="flex gap-2 p-3 rounded-lg bg-amber-50 text-amber-900"><AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />Sans numéro de facture : {noInvoice.join(", ")}. Complétez-le, ou expliquez-le dans le justificatif.</p>}
          {remaining > 0 && <label className="flex gap-2 items-start text-gray-800"><input type="checkbox" className="mt-1" checked={partial} onChange={e => setPartial(e.target.checked)} /> Il reste {n(remaining)} unité(s) à recevoir. Je confirme que ces coûts sont définitifs aussi pour elles.</label>}
          <L label="Justificatif de la finalisation *"><textarea rows={2} className={field} placeholder="Factures définitives reçues le…" value={note} onChange={e => setNote(e.target.value)} /></L>
          <p className="text-xs text-gray-500">Après confirmation, les frais et les coûts de cette commande ne sont plus modifiables. Les coûts des sorties passées et leur historique restent inchangés.</p>
          <div className="flex justify-end gap-2"><Button variant="secondary" disabled={busy} onClick={() => { setPreview(null); setError(null) }}>Corriger les montants</Button><Button disabled={busy} onClick={() => send(true)}>{busy ? "Enregistrement…" : "Rendre les coûts définitifs"}</Button></div>
        </div>
      )}
    </Modal>
  )
}
