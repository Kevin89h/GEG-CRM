"use client"

import { useMemo, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { Plus } from "lucide-react"
import { Button } from "@/components/ui/Button"
import { Modal } from "@/components/ui/Modal"
import { DataTable, type Column } from "@/components/ui/DataTable"
import { StockTitle } from "@/components/stock/StockNav"
import { usePerms } from "@/components/PermissionsProvider"
import { formatCurrency } from "@/lib/utils"
import { PACKAGING_OPTIONS, TYPE_LABEL, isGoods, unitMismatch } from "@/lib/product-labels"

export interface CatalogueRow {
  id: string; code: string | null; reference: string | null; name: string; brand: string | null; packaging: string | null; toValidate: boolean; type: string
  category: string | null; unit: string | null; active: boolean; sell: number | null; sellCurrency: string
  /** "produits.prix_achat" only */
  last?: number | null; lastCurrency?: string | null; lastOrder?: string | null
  /** "stock.valeur" only */
  cump?: number | null
}
type Ref = { id: string; name: string }
const input = "mt-1 w-full px-3 py-2 text-sm font-normal border border-gray-200 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
const EMPTY = { name: "", product_type: "storable", brand: "", packaging: "", packaging_other: "", unit_id: "", category_id: "", reference: "", description: "", sell_price: "", currency: "GNF" }

export default function ProduitsClient({ rows, locale, company, currency, categories, units: initialUnits, seeBuy, seeValue, openNew }: {
  rows: CatalogueRow[]; locale: string; company: string; currency: string; categories: Ref[]; units: Ref[]; seeBuy: boolean; seeValue: boolean; openNew: boolean
}) {
  const router = useRouter()
  const { can } = usePerms()
  const canCreate = can("produits.gerer"), canUnit = can("parametres.gerer")   // display only: checked again by the API
  const [open, setOpen] = useState(openNew)
  const [form, setForm] = useState({ ...EMPTY, currency })
  const [units, setUnits] = useState(initialUnits)
  const [newUnit, setNewUnit] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const goods = isGoods(form.product_type)
  const set = (k: keyof typeof EMPTY, v: string) => setForm(f => ({ ...f, [k]: v }))

  const columns = useMemo<Column<CatalogueRow>[]>(() => {
    const href = (r: CatalogueRow) => `/${locale}/stock/produits/${r.id}`
    const missing = <span className="text-gray-400">Non renseigné</span>
    return [
      { key: "code", label: "Code", value: r => r.code, render: r => <Link className="font-medium text-blue-700 hover:underline whitespace-nowrap" href={href(r)}>{r.code ?? "Sans code"}</Link> },
      { key: "name", label: "Produit", className: "min-w-[170px]", value: r => r.name, render: r => <Link className="hover:text-blue-700 hover:underline" href={href(r)}>{r.name}{r.toValidate && <span className="block text-xs text-amber-700">Conditionnement à valider par un Manager</span>}</Link> },
      { key: "brand", label: "Marque", type: "list", value: r => r.brand },
      { key: "category", label: "Catégorie", type: "list", value: r => r.category },
      { key: "packaging", label: "Conditionnement", type: "list", value: r => r.packaging, render: r => r.packaging ?? (isGoods(r.type) ? missing : <span className="text-gray-300">—</span>) },
      { key: "unit", label: "Compté en", type: "list", hint: "Une unité de stock = un conditionnement de la fiche", value: r => isGoods(r.type) && r.packaging ? unitMismatch(r.packaging, r.unit) ? "Unité à vérifier" : "Conditionnement" : r.unit,
        render: r => !isGoods(r.type) || !r.packaging ? r.unit ?? missing : unitMismatch(r.packaging, r.unit) ? <span className="text-amber-700 whitespace-nowrap" title="Ancienne unité de mesure de la fiche, différente de son conditionnement">Unité « {r.unit} »<span className="block text-xs">à vérifier</span></span> : "Conditionnement" },
      { key: "type", label: "Type", type: "list", value: r => (TYPE_LABEL[r.type] ?? r.type).split(" (")[0] },
      { key: "reference", label: "Réf. commerciale", value: r => r.reference },
      ...(seeBuy ? [{ key: "last", label: "Dernier prix d'achat", type: "number" as const, hint: "Prix unitaire de la dernière commande fournisseur validée, hors frais annexes", value: (r: CatalogueRow) => r.last,
        render: (r: CatalogueRow) => r.last == null ? <span className="text-gray-300">—</span> : <span className="whitespace-nowrap" title={r.lastOrder ?? undefined}>{formatCurrency(r.last, r.lastCurrency ?? currency)}</span> }] : []),
      ...(seeValue ? [{ key: "cump", label: "Coût moyen (CUMP)", type: "number" as const, hint: "Coût moyen pondéré du stock de la société, frais annexes compris", value: (r: CatalogueRow) => r.cump == null ? null : Math.round(r.cump),
        render: (r: CatalogueRow) => r.cump == null ? <span className="text-gray-300">—</span> : <span className="whitespace-nowrap">{formatCurrency(r.cump, currency)}</span> }] : []),
      { key: "sell", label: "Prix de vente indicatif", type: "number", hint: "Prix proposé sur la fiche. Le prix réel est celui du devis ou de la facture.", value: r => r.sell, render: r => r.sell == null ? <span className="text-gray-300">—</span> : <span className="whitespace-nowrap">{formatCurrency(r.sell, r.sellCurrency)}</span> },
      { key: "active", label: "Statut", type: "list", value: r => r.active ? "Active" : "Inactive" },
    ]
  }, [locale, currency, seeBuy, seeValue])

  async function addUnit() {
    setError(null)
    const res = await fetch("/api/units", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: newUnit, type: "unit" }) })
    const json = await res.json().catch(() => ({}))
    if (!res.ok || !json.unit) { setError(json.error ?? "Unité non créée"); return }
    setUnits(u => [...u, json.unit]); set("unit_id", json.unit.id); setNewUnit(null)
  }
  async function save() {
    setError(null)
    if (goods && !form.packaging) return setError("Choisissez le conditionnement.")
    if (goods && form.packaging === "Autre" && !form.packaging_other.trim()) return setError("Précisez le conditionnement « Autre ».")
    setBusy(true)
    try {
      const res = await fetch("/api/stock/produits", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({
        name: form.name, product_type: form.product_type, brand: form.brand.trim() || null, packaging: goods ? form.packaging : null, packaging_other: goods && form.packaging === "Autre" ? form.packaging_other.trim() : null,
        unit_ids: !goods && form.unit_id ? [form.unit_id] : null, category_id: form.category_id || null, reference: form.reference.trim() || null, description: form.description.trim() || null,
        sell_price: form.sell_price ? Number(form.sell_price) : null, currency: form.currency,
      }) })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) { setError(json.error ?? "Fiche non créée"); return }
      router.push(`/${locale}/stock/produits/${json.id}`)
    } catch { setError("Connexion impossible : la fiche n'a pas été créée") } finally { setBusy(false) }
  }

  return (
    <div className="space-y-4">
      <StockTitle title="Catalogue produits" subtitle={`${company} · ${rows.length.toLocaleString("fr")} fiches`}>
        {canCreate && <Button onClick={() => { setError(null); setOpen(true) }}><Plus className="w-4 h-4" /> Nouveau produit</Button>}
      </StockTitle>
      <DataTable name="catalogue-produits" rows={rows} rowKey={r => r.id} columns={columns} initialSort={{ key: "code", dir: "desc" }} searchPlaceholder="Code, produit, marque, conditionnement…" empty="Aucune fiche" rowClass={r => r.active ? "" : "text-gray-400"} />

      <Modal open={open && canCreate} onClose={() => setOpen(false)} title="Nouveau produit" className="max-w-2xl">
        <form className="space-y-4 text-sm font-medium text-gray-700" onSubmit={e => { e.preventDefault(); save() }}>
          <div className="grid sm:grid-cols-2 gap-4">
            <label className="sm:col-span-2">Désignation *<input required autoFocus className={input} value={form.name} onChange={e => set("name", e.target.value)} /></label>
            <label>Type *<select className={input} data-testid="new-type" value={form.product_type} onChange={e => set("product_type", e.target.value)}>{Object.entries(TYPE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
            <label>Marque<input className={input} value={form.brand} onChange={e => set("brand", e.target.value)} /></label>
            {goods && <label>Conditionnement *<select className={input} data-testid="new-packaging" value={form.packaging} onChange={e => set("packaging", e.target.value)}><option value="">Choisir…</option>{PACKAGING_OPTIONS.map(p => <option key={p}>{p}</option>)}</select></label>}
            {goods && form.packaging === "Autre" && <label>Précision du conditionnement *<input className={input} placeholder="Fût 180 kg" value={form.packaging_other} onChange={e => set("packaging_other", e.target.value)} /><span className="block text-xs font-normal text-amber-700 mt-1">Un Manager doit valider ce conditionnement avant l&apos;utilisation de la fiche.</span></label>}
            {goods ? <p className="self-end pb-2 text-xs font-normal text-gray-500">Le stock, les achats et les ventes se comptent en nombre de conditionnements : 10 bidons de 20 L = 10.</p> : <div>
              <label>Unité de mesure<select className={input} value={form.unit_id} onChange={e => set("unit_id", e.target.value)}><option value="">Choisir…</option>{units.map(u => <option key={u.id} value={u.id}>{u.name}</option>)}</select></label>
              {canUnit && newUnit === null && <button type="button" className="mt-1 text-xs text-blue-700 hover:underline" onClick={() => setNewUnit("")}>Ajouter une unité</button>}
              {newUnit !== null && <div className="mt-1 flex gap-2"><input aria-label="Nouvelle unité" className="flex-1 px-2 py-1 border border-gray-200 rounded font-normal" value={newUnit} onChange={e => setNewUnit(e.target.value)} /><Button type="button" size="sm" disabled={!newUnit.trim()} onClick={addUnit}>Ajouter</Button></div>}
            </div>}
            <label>Catégorie<select className={input} value={form.category_id} onChange={e => set("category_id", e.target.value)}><option value="">Aucune</option>{categories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
            <label>Référence commerciale<input className={input} value={form.reference} onChange={e => set("reference", e.target.value)} /><span className="block text-xs font-normal text-gray-500 mt-1">Imprimée sur les devis et factures</span></label>
            <label>Prix de vente indicatif<span className="flex gap-2"><input type="number" min="0" step="any" className={input} value={form.sell_price} onChange={e => set("sell_price", e.target.value)} /><select aria-label="Devise" className={`${input} !w-24`} value={form.currency} onChange={e => set("currency", e.target.value)}>{["GNF", "USD", "EUR"].map(c => <option key={c}>{c}</option>)}</select></span></label>
            <label className="sm:col-span-2">Description<textarea rows={2} className={input} value={form.description} onChange={e => set("description", e.target.value)} /></label>
          </div>
          <p className="text-xs font-normal text-gray-500">Le code PRD est attribué automatiquement. Un autre conditionnement ou une autre marque demande une autre fiche.</p>
          {error && <p role="alert" className="font-normal text-red-700 bg-red-50 rounded-lg px-3 py-2">{error}</p>}
          <div className="flex justify-end gap-2"><Button type="button" variant="secondary" onClick={() => setOpen(false)}>Fermer</Button><Button type="submit" disabled={busy || !form.name.trim()}>{busy ? "Création…" : "Créer la fiche"}</Button></div>
        </form>
      </Modal>
    </div>
  )
}
