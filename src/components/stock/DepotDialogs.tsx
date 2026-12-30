"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { Button } from "@/components/ui/Button"
import { Modal } from "@/components/ui/Modal"

export interface DepotFormValue { id: string | null; name: string; city: string; address: string; confirmed: boolean; storedAddress?: boolean }
const input = "w-full mt-1 px-3 py-2 text-sm font-normal border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"

/** Creation / change of a depot, and its deactivation. Checked again by the API, journalised by the database. */
export function useDepotSave(after: (message: string, id?: string) => void) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  async function send(method: "POST" | "PATCH", body: Record<string, unknown>, message: string) {
    setBusy(true); setError(null)
    try {
      const res = await fetch("/api/warehouses", { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) { setError(json.error ?? `Erreur ${res.status} : rien n'a été enregistré`); return }
      after(message, json.id); router.refresh()
    } catch { setError("Connexion impossible : rien n'a été enregistré") } finally { setBusy(false) }
  }
  return { busy, error, setError, send }
}

export function DepotFormModal({ value, onClose, onSaved }: { value: DepotFormValue; onClose: () => void; onSaved: (message: string, id?: string) => void }) {
  const [form, setForm] = useState(value)
  const { busy, error, send } = useDepotSave(onSaved)
  // a recorded text nobody confirmed is not shown as an address, nor erased by an empty field
  const withAddress = !!form.address.trim() || value.confirmed || !form.id
  return (
    <Modal open onClose={onClose} title={form.id ? "Modifier le dépôt" : "Nouveau dépôt"}>
      <form className="space-y-4 text-sm font-medium text-gray-700" onSubmit={e => { e.preventDefault(); send(form.id ? "PATCH" : "POST", { id: form.id, name: form.name, city: form.city, ...(withAddress ? { address: form.address } : {}), address_confirmed: form.confirmed }, form.id ? "Dépôt modifié." : "Dépôt créé.") }}>
        <label className="block">Nom *<input autoFocus required className={input} placeholder="Lambanyi" value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} /></label>
        <label className="block">Ville<input className={input} placeholder="Conakry" value={form.city} onChange={e => setForm({ ...form, city: e.target.value })} /></label>
        <label className="block">Adresse<input className={input} placeholder="Adresse à confirmer" value={form.address} onChange={e => setForm({ ...form, address: e.target.value, confirmed: false })} /></label>
        <label className="flex items-center gap-2 font-normal"><input type="checkbox" checked={form.confirmed} disabled={!form.address.trim()} onChange={e => setForm({ ...form, confirmed: e.target.checked })} /> Adresse vérifiée avec l&apos;équipe</label>
        <p className="text-xs font-normal text-gray-500">Sans cette vérification, la fiche affiche « Adresse à confirmer ».</p>
        {error && <p role="alert" className="font-normal text-red-700 bg-red-50 rounded-lg px-3 py-2">{error}</p>}
        <div className="flex justify-end gap-2"><Button type="button" variant="secondary" onClick={onClose}>Fermer</Button><Button type="submit" disabled={busy || !form.name.trim()}>{busy ? "Enregistrement…" : "Enregistrer"}</Button></div>
      </form>
    </Modal>
  )
}

export function DepotToggleModal({ id, label, active, onClose, onSaved }: { id: string; label: string; active: boolean; onClose: () => void; onSaved: (message: string) => void }) {
  const { busy, error, send } = useDepotSave(onSaved)
  return (
    <Modal open onClose={onClose} title={active ? `Désactiver ${label} ?` : `Réactiver ${label} ?`}>
      <div className="space-y-4 text-sm text-gray-700">
        <p>{active ? "Le dépôt ne sera plus proposé pour les nouvelles opérations. Rien n'est supprimé, et il peut être réactivé. La désactivation est refusée s'il contient du stock ou si une opération est en cours." : "Le dépôt sera de nouveau proposé pour les réceptions, transferts et livraisons."}</p>
        {error && <p role="alert" className="text-red-700 bg-red-50 rounded-lg px-3 py-2">{error}</p>}
        <div className="flex justify-end gap-2"><Button variant="secondary" onClick={onClose}>Fermer</Button>
          <Button variant={active ? "danger" : "primary"} disabled={busy} onClick={() => send("PATCH", { id, is_active: !active }, active ? "Dépôt désactivé." : "Dépôt réactivé.")}>{active ? "Désactiver" : "Réactiver"}</Button></div>
      </div>
    </Modal>
  )
}
