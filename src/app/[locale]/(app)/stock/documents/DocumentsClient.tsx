"use client"

import { useRef, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { FileText, Upload } from "lucide-react"
import { DataTable, dateFr } from "@/components/ui/DataTable"
import { StockTitle } from "@/components/stock/StockNav"

export interface Doc {
  id: string; type: string; typeLabel: string; number: string | null; open: boolean; state: string; responsible: string | null; validatedAt: string
  proofName: string | null; proofBy: string | null; proofAt: string | null; lateDays: number; link: string | null
}
const TYPES = ["application/pdf", "image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"]
const STATE: Record<string, string> = { "À signer": "bg-blue-50 text-blue-800", "Signature en retard": "bg-amber-50 text-amber-800", "Clôturé": "bg-emerald-50 text-emerald-800" }

export default function DocumentsClient({ docs, focus }: { docs: Doc[]; focus: string | null }) {
  const router = useRouter()
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)
  const fileRef = useRef<HTMLInputElement>(null), target = useRef<Doc | null>(null)
  const late = docs.filter(d => d.lateDays > 0).length, open = docs.filter(d => d.open).length
  const rows = focus && docs.some(d => d.id === focus) ? docs.filter(d => d.id === focus) : docs

  async function upload(file: File) {
    const doc = target.current
    if (!doc) return
    setError(null); setDone(null)
    // AR-12: same rules as the server, checked before sending
    if (file.size > 15 * 1024 * 1024) return setError("Fichier trop volumineux (15 Mo au plus) : le justificatif n'a pas été enregistré.")
    if (file.type && !TYPES.includes(file.type)) return setError("Format accepté : PDF, JPEG, PNG, WEBP ou HEIC. Le justificatif n'a pas été enregistré.")
    setBusy(doc.id)
    const body = new FormData(); body.append("file", file)
    try {
      const res = await fetch(`/api/stock/documents/${doc.id}/justificatif`, { method: "POST", body }), json = await res.json().catch(() => ({}))
      if (res.ok) { setDone(`${doc.number ?? doc.typeLabel} : exemplaire signé enregistré, document clôturé.`); router.refresh() } else setError(json.error ?? `Erreur ${res.status}`)
    } catch { setError("Envoi impossible : le justificatif n'a pas été enregistré.") } finally { setBusy(null) }
  }
  const btn = "inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-gray-200 bg-white text-gray-700 hover:bg-gray-50 whitespace-nowrap"
  return (
    <div className="space-y-4">
      <StockTitle title="Documents" subtitle="Chaque document validé attend son exemplaire signé, puis il est clôturé. Sans signature, une relance part chaque jour à partir du lendemain." />
      {open > 0 && <p className={`text-sm rounded-lg px-4 py-2.5 border ${late ? "text-amber-900 bg-amber-50 border-amber-200" : "text-gray-700 bg-gray-50 border-gray-200"}`}>{open} document(s) à signer, dont {late} en retard.</p>}
      {error && <p role="alert" className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-4 py-2.5">{error}</p>}
      {done && <p role="status" className="text-sm text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-4 py-2.5">{done}</p>}
      {rows.length < docs.length && <Link href="?" className="text-sm text-blue-700 hover:underline">← Tous les documents</Link>}
      <input ref={fileRef} type="file" accept={TYPES.join(",")} className="hidden" onChange={e => { const f = e.target.files?.[0]; e.target.value = ""; if (f) upload(f) }} />
      <DataTable name="documents-de-stock" rows={rows} rowKey={d => d.id} initialSort={{ key: "at", dir: "desc" }} searchPlaceholder="Référence, responsable…" empty="Aucun document" columns={[
        { key: "number", label: "Référence", value: d => `${d.number ?? "Sans numéro"} — ${d.typeLabel}`, render: d => <span>{d.link ? <Link className="font-medium text-blue-700 hover:underline" href={d.link}>{d.number ?? "Sans numéro"}</Link> : d.number ?? "Sans numéro"}<span className="block text-xs text-gray-500">{d.typeLabel}</span></span> },
        { key: "type", label: "Type", type: "list", value: d => d.typeLabel },
        { key: "at", label: "Validé le", type: "date", value: d => d.validatedAt },
        { key: "responsible", label: "Responsable", type: "list", value: d => d.responsible },
        { key: "state", label: "État", type: "list", value: d => d.state, render: d => <span className={`px-2 py-0.5 rounded text-xs font-medium whitespace-nowrap ${STATE[d.state] ?? "bg-gray-100 text-gray-600"}`}>{d.state}{d.lateDays ? ` (${d.lateDays} j)` : ""}</span> },
        { key: "proof", label: "Exemplaire signé", value: d => d.proofName, render: d => d.proofName ? <span><a className="text-blue-700 hover:underline" target="_blank" rel="noreferrer" href={`/api/stock/documents/${d.id}/justificatif`}>{d.proofName}</a><span className="block text-xs text-gray-500">{d.proofBy ? `${d.proofBy}, ` : ""}{dateFr(d.proofAt)}</span></span> : <span className="text-gray-300">—</span> },
        { key: "actions", label: "", action: true, align: "right", value: () => null, render: d => <span className="inline-flex gap-2">
          {d.type !== "BC" && <a className={btn} target="_blank" rel="noreferrer" href={`/api/stock/documents/${d.id}/pdf`}><FileText className="w-3.5 h-3.5" /> PDF</a>}
          {d.open && <button type="button" className={btn} disabled={busy === d.id} onClick={() => { target.current = d; fileRef.current?.click() }}><Upload className="w-3.5 h-3.5" /> {busy === d.id ? "Envoi…" : "Joindre le signé"}</button>}</span> },
      ]} />
    </div>
  )
}
