"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { AlertTriangle } from "lucide-react"
import { Button } from "@/components/ui/Button"
import { Modal } from "@/components/ui/Modal"
import { formatCurrency } from "@/lib/utils"
import type { OrderView } from "@/app/[locale]/(app)/achats/[id]/AchatDetailClient"
import { L } from "./PurchaseForm"

const field = "w-full px-3 py-2 text-sm border border-gray-200 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
const num = (s: string) => Number(s.replace(",", "."))

/** Reception of a purchase order: what arrived, where, with the supplier's delivery note; summary; recorded once only. */
export function ReceptionModal({ o, today, onClose, onDone }: { o: OrderView; today: string; onClose: () => void; onDone: (message: string) => void }) {
  const router = useRouter()
  const todo = o.lines.filter(l => l.ordered - l.received > 0)
  const [requestId, setRequestId] = useState(() => crypto.randomUUID())
  const [kind, setKind] = useState<"depot" | "direct">("depot")
  const [date, setDate] = useState(today)
  const [depot, setDepot] = useState("")
  const [other, setOther] = useState<Record<string, string>>({})
  const [qty, setQty] = useState<Record<string, string>>({})
  const [target, setTarget] = useState<Record<string, string>>({})
  const [bl, setBl] = useState("")
  const [blDate, setBlDate] = useState("")
  const [file, setFile] = useState<File | null>(null)
  const [reserves, setReserves] = useState("")
  const [step, setStep] = useState<"saisie" | "resume">("saisie")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const lines = todo.map(l => ({ ...l, now: num(qty[l.id] || "0") || 0, rest: l.ordered - l.received, depotId: other[l.id] || depot }))
  const taken = lines.filter(l => l.now > 0)
  const depotName = (id: string) => o.warehouses.find(w => w.id === id)?.name ?? "-"
  const hasStock = todo.some(l => !l.service)

  function check(): string | null {
    if (!date) return "Indiquez la date de réception"
    if (date > today) return "La date de réception ne peut pas être dans le futur"
    if (Object.values(qty).some(v => v && !(num(v) >= 0))) return "Une quantité saisie n'est pas valide"
    if (!taken.length) return "Saisissez au moins une quantité reçue maintenant"
    for (const l of taken) {
      if (l.now > l.rest) return `« ${l.name} » : ${l.now} saisi(s) alors qu'il reste ${l.rest} à recevoir`
      if (l.service) continue
      if (kind === "depot" && !l.depotId) return "Choisissez le dépôt où la marchandise a été reçue"
      if (kind === "direct" && !target[l.id]) return `« ${l.name} » : choisissez la facture client livrée directement`
    }
    return null
  }

  async function submit() {
    if (busy) return
    setBusy(true); setError(null)
    let answered = false
    try {
      const res = await fetch(`/api/achats/${o.id}/receive`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          request_id: requestId, date, supplier_bl: bl, supplier_bl_date: blDate || null, reserves,
          receptionLines: taken.map(l => ({ order_line_id: l.id, quantity: l.now, already_received: l.received, warehouse_id: l.service ? null : kind === "direct" ? o.directId : l.depotId, invoice_line_id: !l.service && kind === "direct" ? target[l.id] : null })),
        }),
      })
      answered = true
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json.error ?? `Erreur ${res.status}`)
      let message = `${json.receptionNumber} enregistré : le stock est à jour.`
      if (file) {
        const fd = new FormData(); fd.append("file", file)
        const up = await fetch(`/api/achats/${o.id}/receptions/${json.receptionId}/bl-fournisseur`, { method: "POST", body: fd }).catch(() => null)
        if (!up?.ok) message += " Le bon de livraison du fournisseur n'a pas pu être joint : ajoutez-le depuis l'onglet Réceptions."
      }
      onDone(message); router.refresh()
    } catch (e) {
      // the server answered "no": a new attempt is a new request. No answer (connection lost): the same number is
      // kept, so a second attempt can never receive the goods twice.
      if (answered) setRequestId(crypto.randomUUID())
      setError(e instanceof Error && answered ? e.message : "Pas de réponse du serveur. Réessayez : la réception ne pourra pas être enregistrée deux fois.")
      setStep("saisie"); setBusy(false)
    }
  }

  return (
    <Modal open onClose={busy ? () => {} : onClose} title={`Réceptionner ${o.number}`} className="max-w-4xl">
      {error && <p role="alert" className="flex gap-2 mb-4 p-3 rounded-lg bg-red-50 text-red-700 text-sm"><AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />{error}</p>}
      {step === "saisie" ? (
        <div className="space-y-4">
          <div className="grid sm:grid-cols-3 gap-3">
            <L label="Date de réception *"><input type="date" className={field} max={today} value={date} onChange={e => setDate(e.target.value)} /></L>
            <L label="Type de réception"><select className={field} value={kind} onChange={e => setKind(e.target.value as "depot" | "direct")}><option value="depot">Entrée dans un dépôt</option>{o.directId && <option value="direct" disabled={!o.directTargets.length}>Livraison directe au client{o.directTargets.length ? "" : " (aucune facture à livrer)"}</option>}</select></L>
            {kind === "depot" && hasStock && <L label="Dépôt de réception *"><select className={field} value={depot} onChange={e => setDepot(e.target.value)}><option value="">Choisir le dépôt…</option>{o.warehouses.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</select></L>}
          </div>
          <div className="overflow-x-auto"><table className="w-full text-sm min-w-[720px]">
            <thead><tr className="bg-gray-50 text-xs text-gray-600"><th className="text-left px-3 py-2">Produit</th><th className="text-right px-3 py-2">Commandé</th><th className="text-right px-3 py-2">Déjà reçu</th><th className="text-right px-3 py-2">Reste</th><th className="text-right px-3 py-2 w-36">Quantité reçue maintenant</th>{(kind === "direct" || o.warehouses.length > 1 && todo.length > 1) && <th className="text-left px-3 py-2 w-56">{kind === "direct" ? "Facture client livrée" : "Autre dépôt pour cette ligne"}</th>}</tr></thead>
            <tbody className="divide-y divide-gray-100">{lines.map(l => (
              <tr key={l.id}>
                <td className="px-3 py-2"><span className="font-mono text-xs text-gray-500 block">{l.code ?? "Sans code"}</span>{l.name}{l.service && <span className="block text-xs text-gray-500">{l.productId ? "Prestation" : "Ligne sans fiche produit"} : aucune entrée en stock</span>}</td>
                <td className="px-3 py-2 text-right tabular-nums">{l.ordered.toLocaleString("fr")}</td><td className="px-3 py-2 text-right tabular-nums">{l.received.toLocaleString("fr")}</td><td className="px-3 py-2 text-right tabular-nums font-semibold">{l.rest.toLocaleString("fr")}</td>
                <td className="px-3 py-2"><input aria-label={`Quantité reçue maintenant ${l.name}`} type="number" min="0" max={l.rest} step="any" className={`${field} text-right ${l.now > l.rest ? "border-red-400" : ""}`} value={qty[l.id] ?? ""} onChange={e => setQty({ ...qty, [l.id]: e.target.value })} />{l.now > l.rest && <span className="block text-xs text-red-600 text-right">Maximum {l.rest}</span>}</td>
                {(kind === "direct" || o.warehouses.length > 1 && todo.length > 1) && <td className="px-3 py-2">{l.service ? "-" : kind === "direct"
                  ? <select aria-label={`Facture ${l.name}`} className={field} value={target[l.id] ?? ""} onChange={e => setTarget({ ...target, [l.id]: e.target.value })}><option value="">Choisir…</option>{o.directTargets.filter(t => t.productId === l.productId).map(t => <option key={t.id} value={t.id}>{t.label} (reste {t.remaining})</option>)}</select>
                  : <select aria-label={`Dépôt ${l.name}`} className={field} value={other[l.id] ?? ""} onChange={e => setOther({ ...other, [l.id]: e.target.value })}><option value="">Dépôt choisi ci-dessus</option>{o.warehouses.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</select>}</td>}
              </tr>))}</tbody>
          </table></div>
          <div className="grid sm:grid-cols-3 gap-3">
            <L label="N° du bon de livraison fournisseur"><input className={field} value={bl} onChange={e => setBl(e.target.value)} /></L>
            <L label="Date de ce bon de livraison"><input type="date" className={field} value={blDate} onChange={e => setBlDate(e.target.value)} /></L>
            <L label="Document original (PDF ou photo)"><input type="file" accept="application/pdf,image/jpeg,image/png,image/webp,image/heic" className="w-full text-sm file:mr-2 file:px-3 file:py-2 file:rounded-lg file:border-0 file:bg-gray-100 file:text-sm" onChange={e => setFile(e.target.files?.[0] ?? null)} /></L>
            <L label="Réserves (casse, manquant, emballage…)" className="sm:col-span-3"><textarea rows={2} className={field} value={reserves} onChange={e => setReserves(e.target.value)} /></L>
          </div>
          <div className="flex justify-end gap-2"><Button variant="secondary" onClick={onClose}>Fermer</Button><Button onClick={() => { const b = check(); setError(b); if (!b) setStep("resume") }}>Vérifier la réception</Button></div>
        </div>
      ) : (
        <div className="space-y-4 text-sm">
          <p className="text-gray-600">Vous allez enregistrer un bon de réception daté du <strong>{new Date(`${date}T12:00:00Z`).toLocaleDateString("fr-FR", { timeZone: "Africa/Conakry" })}</strong>.{taken.some(l => !l.service) && kind === "depot" && " Le stock physique augmente immédiatement."}{kind === "direct" && " La marchandise est livrée au client sans passer par un dépôt."} Une réception validée ne se modifie plus : une erreur se corrige par un retour fournisseur ou un inventaire.</p>
          <ul className="divide-y divide-gray-100 border border-gray-200 rounded-lg">{taken.map(l => (
            <li key={l.id} className="flex flex-wrap justify-between gap-2 px-4 py-2.5"><span><strong>{l.code}</strong> {l.name}<span className="block text-xs text-gray-500">{l.service ? (l.productId ? "Prestation, sans stock" : "Ligne sans fiche produit, sans stock") : kind === "direct" ? o.directTargets.find(t => t.id === target[l.id])?.label : depotName(l.depotId)}{o.prices && l.costPerUnit != null && !l.service && ` · coût de revient prévu ${formatCurrency(l.costPerUnit, o.companyCurrency)} par unité`}</span></span>
              <span className="text-right"><strong className="text-emerald-700">+{l.now.toLocaleString("fr")}</strong><span className="block text-xs text-gray-500">Restera {(l.rest - l.now).toLocaleString("fr")} à recevoir</span></span></li>))}</ul>
          {(bl || file || reserves) && <p className="text-gray-600">{[bl && `BL fournisseur ${bl}`, file && `fichier « ${file.name} »`, reserves && `réserves : ${reserves}`].filter(Boolean).join(" · ")}</p>}
          <div className="flex justify-end gap-2"><Button variant="secondary" disabled={busy} onClick={() => setStep("saisie")}>Corriger</Button><Button disabled={busy} onClick={submit}>{busy ? "Enregistrement…" : "Confirmer la réception"}</Button></div>
        </div>
      )}
    </Modal>
  )
}
