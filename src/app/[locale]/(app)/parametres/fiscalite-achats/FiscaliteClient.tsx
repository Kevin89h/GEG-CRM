"use client"

import { InfoTip } from "@/components/ui/InfoTip"
import { useState } from "react"
import { useRouter } from "next/navigation"
import { Button } from "@/components/ui/Button"
import { Modal } from "@/components/ui/Modal"

export interface TaxRow { id: string; label: string; nature: "recuperable" | "non_recuperable"; rate: number; inCost: boolean; confirmedBy: string; confirmedOn: string; source: string; active: boolean; by: string }
const input = "w-full px-3 py-2 text-sm font-normal border border-gray-200 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
const EMPTY = { label: "", nature: "", rate: "", in_stock_cost: "", confirmed_by: "", confirmed_on: "", source: "" }

export default function FiscaliteClient({ rows, company, editable }: { rows: TaxRow[]; company: string; editable: boolean }) {
  const router = useRouter()
  const [f, setF] = useState(EMPTY), [error, setError] = useState<string | null>(null), [done, setDone] = useState<string | null>(null)
  const [busy, setBusy] = useState(false), [closing, setClosing] = useState<TaxRow | null>(null)
  const set = (p: Partial<typeof EMPTY>) => setF(x => ({ ...x, ...p }))
  async function send(method: "POST" | "PATCH", body: unknown, message: string) {
    setBusy(true); setError(null); setDone(null)
    const res = await fetch("/api/parametres/fiscalite-achats", { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null)
    const json = await res?.json().catch(() => ({}))
    setBusy(false); setClosing(null)
    if (!res?.ok) return setError(json?.error ?? "Connexion impossible : rien n'a été enregistré")
    setDone(message); if (method === "POST") setF(EMPTY)
    router.refresh()
  }
  const label = "block text-sm font-medium text-gray-700 space-y-1"
  return (
    <div className="space-y-5">
      <div><div className="flex items-center gap-1"><h2 className="text-lg font-semibold text-gray-900">Fiscalité des achats, {company}</h2><InfoTip text="Seuls les taux confirmés par le comptable sont proposés dans les commandes fournisseurs." /></div>
        {!editable && <p className="text-sm text-gray-600">Lecture seule : réservé aux Admins et Super admins.</p>}</div>
      {error && <p role="alert" className="text-sm text-red-700 bg-red-50 rounded-lg px-4 py-2.5">{error}</p>}
      {done && <p role="status" className="text-sm text-emerald-800 bg-emerald-50 rounded-lg px-4 py-2.5">{done}</p>}
      <section className="bg-white border border-gray-200 rounded-xl overflow-x-auto">
        {!rows.length ? <p className="p-5 text-sm text-gray-600">Aucun taux confirmé pour le moment. Les commandes « Sans taxe », avec leur justification, peuvent être validées ; les autres restent en brouillon.</p> :
          <table className="w-full text-sm min-w-[760px]"><thead><tr className="bg-gray-50 text-xs text-gray-600 text-left"><th className="px-4 py-2">Taux</th><th className="px-4 py-2">Nature</th><th className="px-4 py-2">Confirmé par</th><th className="px-4 py-2">Document source</th><th className="px-4 py-2">État</th></tr></thead>
            <tbody className="divide-y divide-gray-100">{rows.map(r => <tr key={r.id} className={r.active ? "" : "text-gray-500"}>
              <td className="px-4 py-2.5 font-medium">{r.label}, {r.rate.toLocaleString("fr")} %</td>
              <td className="px-4 py-2.5">{r.nature === "recuperable" ? "TVA récupérable" : `TVA non récupérable, ${r.inCost ? "ajoutée au coût du stock" : "hors coût du stock"}`}</td>
              <td className="px-4 py-2.5">{r.confirmedBy}<span className="block text-xs text-gray-500">le {new Date(r.confirmedOn).toLocaleDateString("fr-FR")}, saisi par {r.by}</span></td><td className="px-4 py-2.5">{r.source}</td>
              <td className="px-4 py-2.5">{r.active && !editable ? "En vigueur" : r.active ? <Button size="sm" variant="secondary" disabled={busy} onClick={() => setClosing(r)}>Ne plus proposer</Button> : "Plus proposé"}</td></tr>)}</tbody></table>}
      </section>
      {editable && <form className="bg-white border border-gray-200 rounded-xl p-5 grid sm:grid-cols-2 gap-4" onSubmit={e => { e.preventDefault(); send("POST", f, "Taux enregistré. Il est proposé dans les commandes fournisseurs.") }}>
        <h3 className="sm:col-span-2 font-semibold text-gray-900">Enregistrer un taux confirmé</h3>
        <label className={label}><span>Libellé *</span><input required className={input} value={f.label} onChange={e => set({ label: e.target.value })} /></label>
        <label className={label}><span>Taux (%) *</span><input required type="number" min="0" max="100" step="any" className={input} value={f.rate} onChange={e => set({ rate: e.target.value })} /></label>
        <label className={label}><span>Nature *</span><select required className={input} value={f.nature} onChange={e => set({ nature: e.target.value, in_stock_cost: "" })}><option value="">Choisir…</option><option value="recuperable">TVA récupérable</option><option value="non_recuperable">TVA non récupérable</option></select></label>
        {f.nature === "non_recuperable" ? <label className={label}><span>Cette TVA entre-t-elle dans le coût du stock ? *</span><select required className={input} value={f.in_stock_cost} onChange={e => set({ in_stock_cost: e.target.value })}><option value="">Réponse du comptable…</option><option value="oui">Oui, ajoutée au coût</option><option value="non">Non</option></select></label> : <span className="hidden sm:block" />}
        <label className={label}><span>Confirmé par (comptable) *</span><input required className={input} value={f.confirmed_by} onChange={e => set({ confirmed_by: e.target.value })} /></label>
        <label className={label}><span>Date de confirmation *</span><input required type="date" className={input} value={f.confirmed_on} onChange={e => set({ confirmed_on: e.target.value })} /></label>
        <label className={`${label} sm:col-span-2`}><span>Document ou texte de référence *</span><input required className={input} value={f.source} onChange={e => set({ source: e.target.value })} /></label>
        <div className="sm:col-span-2 flex justify-end"><Button type="submit" disabled={busy}>{busy ? "Enregistrement…" : "Enregistrer le taux"}</Button></div>
      </form>}
      <Modal open={!!closing} onClose={() => setClosing(null)} title="Ne plus proposer ce taux ?">
        <p className="text-sm text-gray-700">« {closing?.label} » ne sera plus proposé. Les commandes qui l&apos;utilisent le conservent.</p>
        <div className="flex justify-end gap-2 mt-5"><Button variant="secondary" onClick={() => setClosing(null)}>Revenir</Button><Button disabled={busy} onClick={() => send("PATCH", { id: closing!.id }, "Taux retiré des choix.")}>Ne plus proposer</Button></div>
      </Modal>
    </div>
  )
}
