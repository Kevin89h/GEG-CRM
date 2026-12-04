"use client"

import { useRef, useState } from "react"
import Link from "next/link"
import { useParams, useRouter } from "next/navigation"
import { FileSignature, Upload, AlertTriangle, ExternalLink } from "lucide-react"
import { formatDate } from "@/lib/utils"

export interface Doc {
  id: string; type: string; typeLabel: string; number: string | null; status: string; responsible: string; validatedAt: string
  proofName: string | null; proofBy: string | null; proofAt: string | null; lateDays: number; waiting: boolean; link: string | null
}

export default function DocumentsClient({ docs, focus, labels }: { docs: Doc[]; focus: string | null; labels: Record<string, string> }) {
  const router = useRouter()
  const { locale } = useParams() as { locale: string }
  const [type, setType] = useState("")
  const [view, setView] = useState<"a_signer" | "cloture" | "tous">(focus && docs.find(d => d.id === focus)?.status !== "a_signer" ? "tous" : "a_signer")
  const [search, setSearch] = useState("")
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const target = useRef<string | null>(null)

  const shown = docs.filter(d => (!type || d.type === type) && (view === "tous" || (view === "a_signer" ? d.status === "a_signer" : d.status !== "a_signer"))
    && `${d.number ?? ""} ${d.responsible}`.toLowerCase().includes(search.toLowerCase()))
  const late = docs.filter(d => d.lateDays > 0)

  async function upload(file: File) {
    const id = target.current
    if (!id) return
    setError(null)
    // AR-12 : contrôles faits AVANT l'envoi (un fichier trop lourd n'atteint jamais le serveur), mêmes règles que le serveur
    if (file.size > 15 * 1024 * 1024) { setError("Fichier trop volumineux (15 Mo au plus) : le justificatif n'a pas été enregistré."); return }
    if (file.type && !["application/pdf", "image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"].includes(file.type)) {
      setError("Format accepté : PDF, JPEG, PNG, WEBP ou HEIC. Le justificatif n'a pas été enregistré."); return
    }
    setBusy(id)
    const fd = new FormData(); fd.append("file", file)
    try {
      const res = await fetch(`/api/stock/documents/${id}/justificatif`, { method: "POST", body: fd })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) setError(json.error ?? `Erreur ${res.status}`)
      else router.refresh()
    } catch { setError("Envoi impossible : le justificatif n'a pas été enregistré.") }
    setBusy(null)
  }

  return (
    <div className="max-w-6xl mx-auto space-y-5">
      <div>
        <h1 className="text-xl font-bold text-gray-900 flex items-center gap-2"><FileSignature className="w-5 h-5" /> Documents de stock</h1>
        <p className="text-sm text-gray-500 mt-0.5">Chaque document validé attend son exemplaire signé (scan ou photo). Il est clôturé dès que le justificatif est déposé. Relance automatique chaque jour à partir de J+1.</p>
      </div>
      {late.length > 0 && (
        <div className="flex items-start gap-2 p-3 rounded-lg bg-amber-50 text-amber-800 text-sm">
          <AlertTriangle className="w-4 h-4 mt-0.5" /><span><strong>{late.length}</strong> document(s) sans justificatif depuis plus d&apos;un jour.</span>
        </div>
      )}
      <div className="flex flex-wrap gap-2 items-center">
        {(["a_signer", "cloture", "tous"] as const).map(v => (
          <button key={v} onClick={() => setView(v)} className={`px-3 py-1.5 text-sm rounded-lg ${view === v ? "bg-blue-600 text-white" : "bg-white border border-gray-200 text-gray-600"}`}>
            {v === "a_signer" ? `À signer (${docs.filter(d => d.status === "a_signer").length})` : v === "cloture" ? "Clôturés" : "Tous"}
          </button>
        ))}
        <select className="px-3 py-1.5 text-sm border border-gray-200 rounded-lg" value={type} onChange={e => setType(e.target.value)}>
          <option value="">Tous les types</option>
          {Object.entries(labels).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        <input className="flex-1 min-w-48 px-3 py-1.5 text-sm border border-gray-200 rounded-lg" placeholder="N° ou responsable…" value={search} onChange={e => setSearch(e.target.value)} />
      </div>
      {error && <p className="text-sm text-red-600">{error}</p>}
      <input ref={fileRef} type="file" accept="application/pdf,image/jpeg,image/png,image/webp,image/heic" className="hidden"
        onChange={e => { const f = e.target.files?.[0]; e.target.value = ""; if (f) upload(f) }} />

      <div className="bg-white rounded-xl border border-gray-100 shadow-sm overflow-hidden">
        <table className="w-full text-sm">
          <thead className="bg-gray-50 text-gray-500 text-xs uppercase"><tr>
            <th className="text-left px-4 py-2">Document</th><th className="text-left px-4 py-2">N°</th><th className="text-left px-4 py-2">Validé le</th>
            <th className="text-left px-4 py-2">Responsable</th><th className="text-left px-4 py-2">Justificatif signé</th><th></th>
          </tr></thead>
          <tbody className="divide-y divide-gray-50">
            {shown.length === 0 && <tr><td colSpan={6} className="px-4 py-6 text-center text-gray-400">Aucun document</td></tr>}
            {shown.map(d => (
              <tr key={d.id} className={d.id === focus ? "bg-blue-50/60" : d.lateDays ? "bg-amber-50/40" : ""}>
                <td className="px-4 py-2">{d.typeLabel}</td>
                <td className="px-4 py-2 font-medium">{d.link ? <Link className="text-blue-700 hover:underline inline-flex items-center gap-1" href={`/${locale}/${d.link}`}>{d.number ?? "—"}<ExternalLink className="w-3 h-3" /></Link> : d.number ?? "—"}</td>
                <td className="px-4 py-2">{formatDate(d.validatedAt)}</td>
                <td className="px-4 py-2">{d.responsible || "—"}</td>
                <td className="px-4 py-2">
                  {d.proofName
                    ? <a className="text-blue-700 hover:underline" href={`/api/stock/documents/${d.id}/justificatif`} target="_blank" rel="noreferrer">{d.proofName}</a>
                    : d.status === "sans_signature" ? <span className="text-gray-400">Non requis</span>
                    : d.waiting ? <span className="text-gray-500">En attente de réception</span>
                    : <span className={d.lateDays ? "text-amber-700 font-medium" : "text-gray-500"}>{d.lateDays ? `En retard de ${d.lateDays} j` : "À déposer"}</span>}
                  {d.proofBy && <span className="block text-xs text-gray-400">{d.proofBy}, {formatDate(d.proofAt!)}</span>}
                </td>
                <td className="px-4 py-2 text-right whitespace-nowrap">
                  {d.type !== "BC" && <a className="inline-flex items-center px-3 py-1.5 mr-2 text-xs rounded-lg border border-gray-200 text-gray-700 hover:bg-gray-50" href={`/api/stock/documents/${d.id}/pdf`} target="_blank" rel="noreferrer">Imprimer</a>}
                  {d.status === "a_signer" && (
                    <button disabled={busy === d.id} onClick={() => { target.current = d.id; fileRef.current?.click() }}
                      className="inline-flex items-center gap-1 px-3 py-1.5 text-xs rounded-lg bg-blue-600 text-white hover:bg-blue-500 disabled:opacity-50">
                      <Upload className="w-3.5 h-3.5" />{busy === d.id ? "Envoi…" : "Déposer le signé"}
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
