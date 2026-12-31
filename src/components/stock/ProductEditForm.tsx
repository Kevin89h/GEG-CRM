"use client"

import { InfoTip } from "@/components/ui/InfoTip"
import { useState } from "react"
import { Save } from "lucide-react"
import { Button } from "@/components/ui/Button"
import { SearchSelect } from "@/components/ui/SearchSelect"
import ClassementFields from "@/components/stock/ClassementFields"
import { classementError, type CatalogLists, type Classement } from "@/lib/catalog-refs"
import { DESCRIPTION_EXAMPLE, DESCRIPTION_HINT, isGoods, isStocked } from "@/lib/product-labels"
import type { Packaging } from "@/lib/packaging"
import type { ProductSheet } from "@/app/[locale]/(app)/stock/produits/[id]/ProductDetailClient"

const input = "mt-1 w-full px-3 py-2 text-sm font-normal text-gray-900 border border-gray-200 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
const title = "text-xs font-semibold text-gray-500 uppercase tracking-wide mb-2"
const hint = "block text-xs font-normal text-gray-500 mt-1"
const toForm = (p: ProductSheet) => ({
  name: p.name, brand: p.brand ?? "", reference: p.reference ?? "", unit_id: p.unit?.id ?? "", description: p.description ?? "",
  sell_price: String(p.sell_price ?? ""), currency: p.currency, buy_price: String(p.buy_price ?? ""), buy_price_currency: p.buy_price_currency ?? p.currency,
  cl: { product_type: p.product_type ?? "storable", category_id: p.category?.id ?? "", subcategory_id: p.subcategory?.id ?? "", grade: p.grade ?? "", grade_na: !!p.grade_na } as Classement,
})

/** Same fields, same order as the creation form (GEG 31/12/2026). A stored value that is no longer in the form is never sent back, so never erased. */
export default function ProductEditForm({ product, lists, packagings, seeBuy, oldPackaging, blockers, busy, error, onError, onSave, onCancel }: {
  product: ProductSheet; lists: CatalogLists; packagings: Packaging[]; seeBuy: boolean; oldPackaging: string | null; /** stock, reservations and operations in progress: the type cannot leave the stock follow-up */ blockers: string[]; busy: boolean; error: string | null
  onError: (e: string | null) => void; onSave: (body: Record<string, unknown>) => void; onCancel: () => void
}) {
  const [form, setForm] = useState(() => toForm(product))
  const f = <K extends keyof typeof form>(k: K, v: (typeof form)[K]) => { setForm(x => ({ ...x, [k]: v })); onError(null) }
  const goods = isGoods(form.cl.product_type), discount = form.cl.product_type === "discount"

  const stuck = isStocked(product.product_type) && !isStocked(form.cl.product_type) && blockers.length > 0

  function save() {
    const n = (v: string) => (v === "" ? null : Number(v))
    // classification sent only when a person changed it: an older sheet stays editable as it is
    const before = toForm(product).cl, moved = (Object.keys(before) as (keyof Classement)[]).some(k => before[k] !== form.cl[k])
    const missing = moved ? classementError(lists.categories, form.cl) : null
    if (missing) return onError(missing)
    onSave({
      name: form.name, reference: form.reference.trim() || null, description: form.description.trim() ? form.description : null,
      ...(moved ? { ...form.cl, category_id: form.cl.category_id || null, subcategory_id: form.cl.subcategory_id || null, grade: form.cl.grade || null } : {}),
      // packaging sent only when a person chose another one (an older sheet stays editable, nothing is converted)
      ...(goods ? { brand: form.brand.trim() || null, ...(form.unit_id !== (product.unit?.id ?? "") ? { unit_id: form.unit_id || null } : {}) } : {}),
      // hidden prices are never sent back: they would erase the stored values
      ...(discount ? {} : { sell_price: n(form.sell_price), currency: form.currency, ...(seeBuy ? { buy_price: n(form.buy_price), buy_price_currency: form.buy_price_currency } : {}) }),
    })
  }
  const money = (label: string, k: "buy_price" | "sell_price", c: "buy_price_currency" | "currency", help: string) => (
    <label>{label}<span className="flex gap-2"><input type="number" min="0" step="any" data-testid={`edit-${k}`} className={input} value={form[k]} onChange={e => f(k, e.target.value)} />
      <select aria-label={`Devise, ${label}`} className={`${input} !w-24`} value={form[c]} onChange={e => f(c, e.target.value)}>{["GNF", "USD", "EUR"].map(x => <option key={x}>{x}</option>)}</select></span><span className={hint}>{help}</span></label>)

  return (
    <form data-testid="edit-form" className="max-w-4xl space-y-5 bg-white rounded-xl border border-gray-200 px-5 py-4 text-sm font-medium text-gray-700" onSubmit={e => { e.preventDefault(); save() }}>
      <section><h3 className={title}>Identification</h3>
        <div className="grid sm:grid-cols-2 gap-4">
          <label className="sm:col-span-2">Nom du produit *<input required data-testid="edit-name" className={input} value={form.name} onChange={e => f("name", e.target.value)} /></label>
          {goods && <div>Marque<SearchSelect label="Marque" testId="edit-brand" className={input} value={form.brand} options={lists.brands} onChange={v => f("brand", v)} placeholder="Rechercher une marque…" empty="Marque absente de la liste : un Admin peut l'ajouter dans les paramètres." /></div>}
          <label>Référence commerciale<input data-testid="edit-reference" className={input} value={form.reference} onChange={e => f("reference", e.target.value)} /><span className={hint}>Facultative : seulement si une référence existe déjà</span></label>
        </div></section>
      <section><h3 className={title}>Classification</h3>
        <div className="grid sm:grid-cols-2 gap-4"><ClassementFields lists={lists} value={form.cl} onChange={c => f("cl", c)} className={input} keep={[product.category, product.subcategory]} /></div>
        {stuck && <div role="alert" data-testid="type-bloque" className="mt-3 font-normal text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2"><p className="font-medium">Changement de type impossible tant que cet article est suivi en stock :</p><ul className="list-disc pl-5">{blockers.map(b => <li key={b}>{b}</li>)}</ul></div>}</section>
      {goods && <section><h3 className={title}>Conditionnement<InfoTip text="Une fiche correspond à un seul conditionnement. Aucune quantité n'est convertie." /></h3>
        <div className="grid sm:grid-cols-2 gap-4"><label>Conditionnement *<select className={input} data-testid="packaging-select" value={form.unit_id} onChange={e => f("unit_id", e.target.value)}>
          {!product.unit?.kind && <option value={product.unit?.id ?? ""}>{oldPackaging ? `Ancienne valeur « ${oldPackaging} », à confirmer` : "À renseigner"}</option>}
          {product.unit?.kind && !packagings.some(p => p.id === product.unit!.id) && <option value={product.unit.id}>{product.unit.name} (désactivé)</option>}
          {packagings.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label></div></section>}
      {!discount && <section><h3 className={title}>Prix indicatifs</h3>
        <div className="grid sm:grid-cols-2 gap-4">
          {seeBuy && money("Prix d'achat HT", "buy_price", "buy_price_currency", isStocked(form.cl.product_type) ? "Repère. Le coût réel vient des réceptions." : "Repère saisi à la main.")}
          {money("Prix de vente HT", "sell_price", "currency", "Proposé sur les devis, modifiable à chaque vente.")}
        </div></section>}
      <section><h3 className={title}>Description</h3><textarea aria-label="Description" aria-describedby="edit-description-hint" data-testid="edit-description" rows={2} className={`${input} placeholder:text-gray-400`} placeholder={DESCRIPTION_EXAMPLE} value={form.description} onChange={e => f("description", e.target.value)} /><span id="edit-description-hint" className={hint}>{DESCRIPTION_HINT}</span></section>
      {error && <p role="alert" className="font-normal text-red-700 bg-red-50 rounded-lg px-3 py-2">{error}</p>}
      <div className="flex flex-wrap items-center justify-end gap-2 pr-14 sm:pr-0"><Button type="button" variant="secondary" onClick={onCancel}>Annuler</Button><Button type="submit" disabled={busy || stuck || !form.name.trim()}><Save className="w-4 h-4" /> {busy ? "Enregistrement…" : "Enregistrer"}</Button></div>
    </form>
  )
}
