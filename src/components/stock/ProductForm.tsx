"use client"

import { useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { Button } from "@/components/ui/Button"
import { usePerms } from "@/components/PermissionsProvider"
import { SearchSelect } from "@/components/ui/SearchSelect"
import { DESCRIPTION_EXAMPLE, DESCRIPTION_HINT, isGoods, isStocked } from "@/lib/product-labels"
import { classementError, type CatalogLists, type Classement } from "@/lib/catalog-refs"
import { similarItems, type CatalogItem } from "@/lib/similar-items"
import type { Packaging } from "@/lib/packaging"
import ClassementFields from "./ClassementFields"
import SimilarItems from "./SimilarItems"

interface Refs extends CatalogLists { packagings: Packaging[]; items: CatalogItem[] }
export interface CreatedProduct { id: string; name: string; reference: string | null; sell_price: number | null; currency: string; unit_id: string | null; unit: { id: string; name: string } | null }
const CURRENCIES = ["GNF", "USD", "EUR"]
const input = "mt-1 w-full px-3 py-2 text-sm font-normal border border-gray-200 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
const title = "text-xs font-semibold text-gray-500 uppercase tracking-wide mb-2"

/** The ONLY creation form of a sheet: catalogue, new quote and new invoice. One sheet = one packaging of the referential.
 *  Every list is controlled: a missing value is added by an Admin in the settings, never typed here. */
export default function ProductForm({ locale, currency, initialName = "", submitLabel = "Créer la fiche", onCreated, onCancel }: {
  locale: string; currency: string; initialName?: string; submitLabel?: string; onCreated: (p: CreatedProduct) => void; onCancel: () => void
}) {
  const { can } = usePerms()
  const seeBuy = can("produits.prix_achat"), canRefs = can("catalogue.referentiels")   // display only: checked again by the API
  const cur = CURRENCIES.includes(currency) ? currency : "GNF"
  const [refs, setRefs] = useState<Refs | null>(null)
  const [f, setF] = useState({ name: initialName, brand: "", reference: "", unit_id: "", buy_price: "", buy_price_currency: cur, sell_price: "", currency: cur, description: "" })
  const [cl, setCl] = useState<Classement>({ product_type: "storable", category_id: "", subcategory_id: "", grade: "", grade_na: false })
  const [checked, setChecked] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const set = (k: keyof typeof f, v: string) => { setF(x => ({ ...x, [k]: v })); setError(null) }
  const goods = isGoods(cl.product_type), discount = cl.product_type === "discount"
  useEffect(() => {
    let live = true
    fetch("/api/stock/produits/referentiels").then(async r => { const j = await r.json(); if (!r.ok) throw new Error(j.error); if (live) setRefs(j) })
      .catch(() => { if (live) setError("Listes non chargées : fermez puis rouvrez le formulaire.") })
    return () => { live = false }
  }, [])

  const packaging = goods ? refs?.packagings.find(p => p.id === f.unit_id)?.name ?? null : null
  const similar = useMemo(() => similarItems({ name: f.name, brand: f.brand, packaging, grade: cl.grade || null }, refs?.items ?? []), [f.name, f.brand, packaging, cl.grade, refs])
  const close = similar.filter(s => s.active && !s.distinct)
  // the confirmation is given for the articles shown: a new similar article asks again
  const seen = close.map(s => s.id).sort().join(), confirmed = checked === seen

  async function save() {
    const missing = classementError(refs?.categories ?? [], cl)
    if (missing) return setError(missing)
    if (goods && !f.unit_id) return setError("Choisissez le conditionnement.")
    if (close.length && !confirmed) return setError("Des articles similaires existent déjà : vérifiez la liste, puis cochez la case.")
    setBusy(true); setError(null)
    try {
      const n = (v: string) => (v === "" ? null : Number(v))
      const res = await fetch("/api/stock/produits", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({
        name: f.name, brand: goods ? f.brand : "", reference: f.reference.trim() || null, ...cl, unit_id: goods ? f.unit_id : null, description: f.description.trim() || null,
        sell_price: discount ? null : n(f.sell_price), currency: f.currency, ...(seeBuy && !discount ? { buy_price: n(f.buy_price), buy_price_currency: f.buy_price_currency } : {}),
      }) })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) { setError(json.error ?? "Fiche non créée"); return }
      onCreated(json)
    } catch { setError("Connexion impossible : la fiche n'a pas été créée") } finally { setBusy(false) }
  }
  const money = (label: string, price: "buy_price" | "sell_price", c: "buy_price_currency" | "currency", hint: string) => (
    <label>{label}<span className="flex gap-2"><input type="number" min="0" step="any" data-testid={`new-${price}`} className={input} value={f[price]} onChange={e => set(price, e.target.value)} />
      <select aria-label={`Devise, ${label}`} className={`${input} !w-24`} value={f[c]} onChange={e => set(c, e.target.value)}>{CURRENCIES.map(x => <option key={x}>{x}</option>)}</select></span>
      <span className="block text-xs font-normal text-gray-500 mt-1">{hint}</span></label>)

  return (
    <form className="space-y-5 text-sm font-medium text-gray-700" onSubmit={e => { e.preventDefault(); e.stopPropagation(); save() }}>
      <section><h3 className={title}>Identification</h3>
        <div className="grid sm:grid-cols-2 gap-4">
          <label className="sm:col-span-2">Nom du produit *<input required autoFocus data-testid="new-name" className={input} value={f.name} onChange={e => set("name", e.target.value)} /></label>
          {goods && <div>Marque<SearchSelect label="Marque" testId="new-brand" className={input} value={f.brand} options={refs?.brands ?? []} onChange={v => set("brand", v)} placeholder={refs ? "Rechercher une marque…" : "Chargement…"} empty="Marque absente de la liste : un Admin peut l'ajouter dans les paramètres." /></div>}
          <label>Référence commerciale<input data-testid="new-reference" className={input} value={f.reference} onChange={e => set("reference", e.target.value)} /><span className="block text-xs font-normal text-gray-500 mt-1">Facultative : seulement si une référence existe déjà</span></label>
          <label>Code interne<input readOnly tabIndex={-1} data-testid="new-code" className={`${input} !bg-gray-50 text-gray-500`} value="PRD attribué à l'enregistrement" /><span className="block text-xs font-normal text-gray-500 mt-1">Automatique, unique, non modifiable</span></label>
          <div className="sm:col-span-2 empty:hidden"><SimilarItems items={similar} locale={locale} confirmed={confirmed} onConfirm={v => { setChecked(v ? seen : null); setError(null) }} /></div>
        </div></section>
      <section><h3 className={title}>Classification</h3>
        <div className="grid sm:grid-cols-2 gap-4"><ClassementFields lists={refs} value={cl} className={input} onChange={c => { setCl(c); setError(null) }} /></div></section>
      {goods && <section><h3 className={title}>Conditionnement</h3>
        <div className="grid sm:grid-cols-2 gap-4">
          <label>Conditionnement *<select className={input} data-testid="new-packaging" value={f.unit_id} onChange={e => set("unit_id", e.target.value)}><option value="">{refs ? "Choisir…" : "Chargement…"}</option>{refs?.packagings.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
          <p className="self-end pb-1 text-xs font-normal text-gray-500">Une fiche = un conditionnement. 10 bidons de 20 L se comptent 10. {canRefs ? <Link href={`/${locale}/parametres/unites`} target="_blank" className="text-blue-700 hover:underline">Gérer les listes</Link> : "S'il manque dans la liste, demandez à un Admin de l'ajouter."}</p>
        </div></section>}
      {!discount && <section><h3 className={title}>Prix indicatifs</h3>
        <div className="grid sm:grid-cols-2 gap-4">
          {seeBuy && money("Prix d'achat HT", "buy_price", "buy_price_currency", isStocked(cl.product_type) ? "Repère. Le coût réel vient des réceptions." : "Repère saisi à la main.")}
          {money("Prix de vente HT", "sell_price", "currency", "Proposé sur les devis, modifiable à chaque vente.")}
        </div></section>}
      <section><h3 className={title}>Description</h3><textarea aria-label="Description" aria-describedby="new-description-hint" data-testid="new-description" rows={2} className={`${input} placeholder:text-gray-400`} placeholder={DESCRIPTION_EXAMPLE} value={f.description} onChange={e => set("description", e.target.value)} /><span id="new-description-hint" className="block text-xs font-normal text-gray-500 mt-1">{DESCRIPTION_HINT}</span></section>
      {error && <p role="alert" className="font-normal text-red-700 bg-red-50 rounded-lg px-3 py-2">{error}</p>}
      <div className="flex items-center justify-end gap-2 pr-14 sm:pr-0"><Button type="button" variant="secondary" onClick={onCancel}>Annuler</Button><Button type="submit" disabled={busy || !refs || !f.name.trim()}>{busy ? "Création…" : submitLabel}</Button></div>
    </form>
  )
}
