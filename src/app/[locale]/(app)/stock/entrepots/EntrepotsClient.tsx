"use client"

import { useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { Pencil, Plus, Power } from "lucide-react"
import { Button } from "@/components/ui/Button"
import { Modal } from "@/components/ui/Modal"
import { DataTable } from "@/components/ui/DataTable"
import { StockTitle } from "@/components/stock/StockNav"
import { usePerms } from "@/components/PermissionsProvider"

export interface DepotRow { id: string; name: string; label: string; city: string | null; address: string | null; kind: string; active: boolean; addressConfirmed: boolean; units: number; products: number; open: number }
interface Form { id: string | null; name: string; city: string; address: string; confirmed: boolean }
const input = "w-full px-3 py-2 text-sm border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"

export default function EntrepotsClient({ rows, locale, serviceUnits }: { rows: DepotRow[]; locale: string; serviceUnits: number }) {
  const router = useRouter()
  const { can } = usePerms()
  const manage = can("stock.entrepots")   // display only: checked again by the API
  const [form, setForm] = useState<Form | null>(null)
  const [toggle, setToggle] = useState<DepotRow | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)
  const depots = rows.filter(r => r.kind === "physical"), special = rows.filter(r => r.kind !== "physical")

  async function send(method: "POST" | "PATCH", body: Record<string, unknown>, message: string) {
    setBusy(true); setError(null)
    try {
      const res = await fetch("/api/warehouses", { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) { setError(json.error ?? `Erreur ${res.status} : rien n'a été enregistré`); return }
      setForm(null); setToggle(null); setDone(message); router.refresh()
    } catch { setError("Connexion impossible : rien n'a été enregistré") } finally { setBusy(false) }
  }
  const edit = (r: DepotRow | null) => { setError(null); setDone(null); setForm(r ? { id: r.id, name: r.name, city: r.city ?? "", address: r.address ?? "", confirmed: r.addressConfirmed } : { id: null, name: "", city: "", address: "", confirmed: false }) }

  return (
    <div className="space-y-4">
      <StockTitle title="Dépôts" subtitle={`${depots.filter(d => d.active).length} actifs, ${depots.filter(d => !d.active).length} inactif(s)`}>
        {manage && <Button onClick={() => edit(null)}><Plus className="w-4 h-4" /> Nouveau dépôt</Button>}
      </StockTitle>
      {done && <p role="status" className="text-sm text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-4 py-2.5">{done}</p>}
      <DataTable name="depots" rows={depots} rowKey={r => r.id} initialSort={{ key: "label", dir: "asc" }} searchPlaceholder="Nom ou ville…" columns={[
        { key: "label", label: "Dépôt", value: r => r.label, render: r => r.active ? <Link className="font-medium text-blue-700 hover:underline" href={`/${locale}/stock?depot=${r.id}`} title="Voir le stock de ce dépôt">{r.label}</Link> : <span className="font-medium text-gray-700">{r.label}</span> },
        { key: "city", label: "Ville", value: r => r.city ?? "Non renseignée", render: r => r.city ?? <span className="text-gray-400">Non renseignée</span> },
        { key: "address", label: "Adresse", value: r => r.addressConfirmed ? r.address : "Adresse à confirmer",
          render: r => r.addressConfirmed ? r.address : <span><span className="text-amber-700">Adresse à confirmer</span>{r.address && <span className="block text-xs text-gray-500">Texte enregistré : {r.address}</span>}</span> },
        { key: "status", label: "Statut", type: "list", value: r => r.active ? "Actif" : "Inactif", render: r => <span className={`px-2 py-0.5 rounded text-xs font-medium ${r.active ? "bg-emerald-50 text-emerald-800" : "bg-gray-100 text-gray-600"}`}>{r.active ? "Actif" : "Inactif"}</span> },
        { key: "units", label: "Unités en stock", type: "number", total: true, value: r => r.units },
        { key: "products", label: "Produits", type: "number", value: r => r.products },
        { key: "open", label: "Opérations en cours", type: "number", hint: "Transferts et inventaires non terminés", value: r => r.open },
        ...(manage ? [{ key: "actions", label: "", action: true, align: "right" as const, value: () => null, render: (r: DepotRow) => (
          <span className="inline-flex gap-2">
            <Button size="sm" variant="secondary" onClick={() => edit(r)}><Pencil className="w-3.5 h-3.5" /> Modifier</Button>
            <Button size="sm" variant="ghost" onClick={() => { setError(null); setDone(null); setToggle(r) }}><Power className="w-3.5 h-3.5" /> {r.active ? "Désactiver" : "Réactiver"}</Button>
          </span>) }] : []),
      ]} />
      <p className="text-xs text-gray-500">Un dépôt inactif n&apos;est plus proposé pour une nouvelle opération. Son historique reste consultable dans les mouvements.{serviceUnits > 0 && ` ${serviceUnits} ancienne(s) unité(s) enregistrée(s) sur des prestations ne sont pas comptées ici.`}</p>

      {special.length > 0 && (
        <section className="bg-white rounded-xl border border-gray-200 shadow-sm px-5 py-4">
          <h2 className="font-semibold text-gray-900">Emplacements particuliers</h2>
          <p className="text-sm text-gray-500 mb-2">Ce ne sont pas des dépôts : aucune réception ordinaire ne peut y être enregistrée.</p>
          <ul className="divide-y divide-gray-100 text-sm">{special.map(r => (
            <li key={r.id} className="flex justify-between py-2"><span>{r.label}<span className="block text-xs text-gray-500">{r.kind === "isolated" ? "Marchandises endommagées ou à contrôler, hors stock disponible" : "La marchandise va du fournisseur au client sans passer par un dépôt"}</span></span><span className="tabular-nums">{r.units.toLocaleString("fr")} unité(s)</span></li>
          ))}</ul>
        </section>
      )}

      <Modal open={!!form && manage} onClose={() => setForm(null)} title={form?.id ? "Modifier le dépôt" : "Nouveau dépôt"}>
        {form && <form className="space-y-4" onSubmit={e => { e.preventDefault(); send(form.id ? "PATCH" : "POST", { id: form.id, name: form.name, city: form.city, address: form.address, address_confirmed: form.confirmed }, form.id ? "Dépôt modifié." : "Dépôt créé.") }}>
          <label className="block text-sm font-medium text-gray-700">Nom *<input autoFocus required className={input} value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} /></label>
          <label className="block text-sm font-medium text-gray-700">Ville<input className={input} value={form.city} onChange={e => setForm({ ...form, city: e.target.value })} /></label>
          <label className="block text-sm font-medium text-gray-700">Adresse<input className={input} value={form.address} onChange={e => setForm({ ...form, address: e.target.value, confirmed: false })} /></label>
          <label className="flex items-center gap-2 text-sm text-gray-700"><input type="checkbox" checked={form.confirmed} disabled={!form.address.trim()} onChange={e => setForm({ ...form, confirmed: e.target.checked })} /> Adresse vérifiée avec l&apos;équipe</label>
          {error && <p role="alert" className="text-sm text-red-700 bg-red-50 rounded-lg px-3 py-2">{error}</p>}
          <div className="flex justify-end gap-2"><Button type="button" variant="secondary" onClick={() => setForm(null)}>Fermer</Button><Button type="submit" disabled={busy || !form.name.trim()}>{busy ? "Enregistrement…" : "Enregistrer"}</Button></div>
        </form>}
      </Modal>
      <Modal open={!!toggle && manage} onClose={() => setToggle(null)} title={toggle?.active ? `Désactiver ${toggle.label} ?` : `Réactiver ${toggle?.label} ?`}>
        {toggle && <div className="space-y-4 text-sm text-gray-700">
          <p>{toggle.active ? "Le dépôt ne sera plus proposé pour les nouvelles opérations. Rien n'est supprimé, et il peut être réactivé. La désactivation est refusée s'il contient du stock ou si une opération est en cours." : "Le dépôt sera de nouveau proposé pour les réceptions, transferts et livraisons."}</p>
          {error && <p role="alert" className="text-red-700 bg-red-50 rounded-lg px-3 py-2">{error}</p>}
          <div className="flex justify-end gap-2"><Button variant="secondary" onClick={() => setToggle(null)}>Fermer</Button>
            <Button variant={toggle.active ? "danger" : "primary"} disabled={busy} onClick={() => send("PATCH", { id: toggle.id, is_active: !toggle.active }, toggle.active ? "Dépôt désactivé." : "Dépôt réactivé.")}>{toggle.active ? "Désactiver" : "Réactiver"}</Button></div>
        </div>}
      </Modal>
    </div>
  )
}
