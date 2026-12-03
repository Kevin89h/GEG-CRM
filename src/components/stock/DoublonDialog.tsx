"use client"

import { useState } from "react"
import Link from "next/link"
import { useParams } from "next/navigation"
import { AlertTriangle, X } from "lucide-react"
import { Button } from "@/components/ui/Button"
import { usePerms } from "@/components/PermissionsProvider"
import { stockOp } from "@/lib/stock-ops-client"
import { formatDate } from "@/lib/utils"

// AR-11 (décision GEG du 03/12/2026) : un devis confirmé ou une facture émise semblable à un document existant du même
// client est bloqué par la base. Une seconde validation par un Admin ou un Super admin (motif obligatoire, tracée)
// permet de continuer ; sinon la demande est envoyée aux Admins.
export interface Similar { id: string; number: string | null; date: string | null; amount: number | null; status: string; criteres: string[]; produits?: string[] | null }

const CRITERES: Record<string, string> = {
  produit_5_jours: "même client et même produit à moins de 5 jours",
  montant_date: "même client, même montant HT et même date",
}

export default function DoublonDialog({ kind, docId, message, similaires, onClose, onApproved }: {
  kind: "devis" | "facture"; docId: string; message: string; similaires: Similar[]; onClose: () => void; onApproved: () => void
}) {
  const { locale } = useParams() as { locale: string }
  const { can } = usePerms()
  const [note, setNote] = useState("")
  const [busy, setBusy] = useState(false)
  const [info, setInfo] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const base = kind === "devis" ? "ventes/devis" : "ventes/factures"

  async function act(action: "doublon.signaler" | "doublon.approuver") {
    setBusy(true); setError(null)
    const r = await stockOp(action, { kind, id: docId, note })
    setBusy(false)
    if (!r.ok) return setError(r.error)
    if (action === "doublon.approuver") onApproved()
    else setInfo("Demande envoyée aux Admins. Le document reste en brouillon jusqu'à leur validation.")
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/30 flex items-center justify-center p-4">
      <div className="bg-white rounded-xl shadow-xl max-w-2xl w-full p-5 space-y-4">
        <div className="flex items-start gap-2">
          <AlertTriangle className="w-5 h-5 text-amber-600 mt-0.5" />
          <p className="flex-1 text-sm text-gray-800">{message}</p>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-700"><X className="w-4 h-4" /></button>
        </div>
        <table className="w-full text-sm border border-gray-100 rounded-lg">
          <thead className="bg-gray-50 text-xs text-gray-500"><tr>
            <th className="text-left px-3 py-2">N°</th><th className="text-left px-3 py-2">Date</th><th className="text-right px-3 py-2">Montant HT</th><th className="text-left px-3 py-2">Ressemblance</th>
          </tr></thead>
          <tbody className="divide-y divide-gray-50">
            {similaires.map(s => (
              <tr key={s.id}>
                <td className="px-3 py-1.5"><Link className="text-blue-700 hover:underline" href={`/${locale}/${base}/${s.id}`} target="_blank">{s.number ?? "Brouillon"}</Link></td>
                <td className="px-3 py-1.5">{s.date ? formatDate(s.date) : "—"}</td>
                <td className="px-3 py-1.5 text-right">{s.amount == null ? "—" : Number(s.amount).toLocaleString("fr")}</td>
                <td className="px-3 py-1.5 text-gray-600">{s.criteres.map(c => CRITERES[c] ?? c).join(" ; ")}{s.produits?.length ? ` (${s.produits.join(", ")})` : ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {info && <p className="text-sm text-emerald-700">{info}</p>}
        {error && <p className="text-sm text-red-600">{error}</p>}
        {can("ventes.doublon_valider") ? (
          <div className="space-y-2">
            <textarea className="w-full px-3 py-2 text-sm border border-gray-200 rounded-lg" rows={2} placeholder="Pourquoi ce n'est pas un doublon (obligatoire, tracé)" value={note} onChange={e => setNote(e.target.value)} />
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={onClose}>Ne pas continuer</Button>
              <Button disabled={busy || !note.trim()} onClick={() => act("doublon.approuver")}>Ce n&apos;est pas un doublon : continuer</Button>
            </div>
          </div>
        ) : (
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={onClose}>Fermer</Button>
            {!info && <Button disabled={busy} onClick={() => act("doublon.signaler")}>Demander la validation d&apos;un Admin</Button>}
          </div>
        )}
      </div>
    </div>
  )
}
