"use client"

import { useRef, useState, type ReactNode } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { ChevronRight, ClipboardList, Download, FileText, Lock, Package, Pencil, Save, Merge, SlidersHorizontal, Trash2, Upload } from "lucide-react"
import { createClient } from "@/lib/supabase/client"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/Button"
import { Modal } from "@/components/ui/Modal"
import { dateFr } from "@/components/ui/DataTable"
import { usePerms } from "@/components/PermissionsProvider"
import MissingInfo, { type MissingPatch } from "@/components/stock/MissingInfo"
import { AvailabilityBreakdown, AvailabilityCards } from "@/components/stock/Availability"
import { stockOp } from "@/lib/stock-ops-client"
import { SearchSelect } from "@/components/ui/SearchSelect"
import ClassementFields from "@/components/stock/ClassementFields"
import { GRADE, classementError, gradeRule, type CatalogLists, type Classement } from "@/lib/catalog-refs"
import { DESCRIPTION_EXAMPLE, DESCRIPTION_HINT, TYPE_LABEL, isGoods, packagingState } from "@/lib/product-labels"
import type { Packaging } from "@/lib/packaging"
import type { AvailabilityDetail } from "@/lib/stock-availability"
import type { RegistryRow } from "@/lib/stock-registry"
import type { LastPurchase } from "@/lib/stock-prices"
import StockCard from "./StockCard"
import PricesTab, { type Valuation } from "./PricesTab"

type Ref = { id: string; name: string }
export interface ProductSheet {
  id: string; name: string; image_url: string | null; product_code: string | null; reference: string | null; merchant_reference: string | null; sku: string | null; origin: string | null
  internal_notes: string | null; description: string | null; buy_price: number | null; buy_price_currency: string | null; sell_price: number | null; currency: string; is_active: boolean
  can_be_sold: boolean | null; can_be_purchased: boolean | null; product_type: string | null; brand: string | null; packaging: string | null; packaging_other: string | null; packaging_status: string | null; to_complete: boolean | null; missing_info: string | null
  barcode: string | null; tva_vente: number | null; tva_achat: number | null; min_stock: number | null; min_stock_alert: boolean | null; category: Ref | null; subcategory: Ref | null; grade: string | null; grade_na: boolean; merged_into: string | null; merged_at: string | null; unit: (Ref & { kind?: string | null }) | null
}
interface Former { id: string; product_code: string | null; name: string; merged_at?: string | null }
interface Doc { id: string; type: string; name: string; url: string; file_size: number | null; created_at: string }
export interface ProductProps {
  product: ProductSheet; availability: AvailabilityDetail; registry: RegistryRow[]; warehouses: { id: string; name: string; kind: string; is_active: boolean }[]; lists: CatalogLists; packagings: Packaging[]; documents: Doc[]
  locale: string; schema: string; currency: string; keptBy: Former | null; former: Former[]; canValidatePackaging: boolean; neverUsed: boolean; blockers: string[]; last: LastPurchase | null; valuation: Valuation | null; initialTab: string; initialDepot: string
}
type Tab = "general" | "prix" | "stock" | "fiche" | "documents"
const DOC_TYPES = [{ value: "technical_sheet", label: "Fiche technique" }, { value: "safety_data_sheet", label: "Fiche de données de sécurité" }, { value: "other", label: "Autre document" }]
const input = "w-full px-3 py-2 text-sm border border-gray-200 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
const DEFAULT_THRESHOLD = 20   // AR-14

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return <div><p className="text-xs font-semibold text-gray-600 mb-1">{label}</p><div className="text-sm text-gray-900">{children}</div>{hint && <p className="text-xs text-gray-500 mt-0.5">{hint}</p>}</div>
}
const Missing = ({ f }: { f?: boolean }) => <span className="text-gray-400">{f ? "Non renseignée" : "Non renseigné"}</span>

const toForm = (p: ProductSheet) => ({
  name: p.name, reference: p.reference ?? "", merchant_reference: p.merchant_reference ?? "", sku: p.sku ?? "", origin: p.origin ?? "", internal_notes: p.internal_notes ?? "", description: p.description ?? "",
  cl: { product_type: p.product_type ?? "storable", category_id: p.category?.id ?? "", subcategory_id: p.subcategory?.id ?? "", grade: p.grade ?? "", grade_na: !!p.grade_na } as Classement, unit_id: p.unit?.id ?? "", brand: p.brand ?? "",
  can_be_sold: p.can_be_sold ?? true, can_be_purchased: p.can_be_purchased ?? true, sell_price: String(p.sell_price ?? ""), currency: p.currency, buy_price: String(p.buy_price ?? ""), buy_price_currency: p.buy_price_currency ?? p.currency,
  tva_vente: String(p.tva_vente ?? ""), tva_achat: String(p.tva_achat ?? ""), barcode: p.barcode ?? "",
})

export default function ProductDetailClient(props: ProductProps) {
  const { availability, registry, warehouses, lists, packagings, locale, currency, canValidatePackaging, last, valuation, initialDepot } = props
  const router = useRouter()
  // Display only (D2): every action is checked again by the API
  const { can } = usePerms()
  const manage = can("produits.gerer") && !props.product.merged_into, canMerge = can("catalogue.fusion") && !props.product.merged_into, seeBuy = can("produits.prix_achat"), canDelete = can("suppression") && !props.product.merged_into
  const [product, setProduct] = useState(props.product)
  const [documents, setDocuments] = useState(props.documents)
  const [form, setForm] = useState(() => toForm(props.product))
  const [editing, setEditing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [ask, setAsk] = useState<null | "off" | "on">(null)
  const [docType, setDocType] = useState("technical_sheet")
  const [min, setMin] = useState(product.min_stock == null ? "" : String(product.min_stock))
  const [alert, setAlert] = useState(product.min_stock_alert !== false)
  const fileRef = useRef<HTMLInputElement>(null), imageRef = useRef<HTMLInputElement>(null)
  const goods = isGoods(product.product_type)
  const packaging = product.packaging === "Autre" ? product.packaging_other : product.packaging
  const tabs = ([["general", "Général"], ["prix", valuation ? "Prix et valorisation" : "Prix"], ...(goods ? [["stock", "Stock"], ["fiche", "Fiche de stock"]] : []), ["documents", documents.length ? `Documents (${documents.length})` : "Documents"]]) as [Tab, string][]
  const [tab, setTab] = useState<Tab>((tabs.find(t => t[0] === props.initialTab)?.[0]) ?? "general")
  const open = (t: Tab) => { setTab(t); window.history.replaceState(null, "", `?onglet=${t}`) }
  const f = <K extends keyof typeof form>(k: K, v: (typeof form)[K]) => setForm(x => ({ ...x, [k]: v }))

  async function patch(body: Record<string, unknown>, message: string) {
    setBusy(true); setError(null); setDone(null)
    try {
      const res = await fetch(`/api/stock/produits/${product.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) { setError(json.error ?? `Erreur ${res.status} : rien n'a été enregistré`); return null }
      setDone(message)
      return json
    } catch { setError("Connexion impossible : rien n'a été enregistré"); return null } finally { setBusy(false) }
  }
  async function save() {
    const n = (v: string) => (v === "" ? null : Number(v))
    // classification sent only when a person changed it: an older sheet stays editable as it is
    const before = toForm(product).cl, moved = (Object.keys(before) as (keyof Classement)[]).some(k => before[k] !== form.cl[k]), missing = moved ? classementError(lists.categories, form.cl) : null
    if (missing) { setDone(null); return setError(missing) }
    const json = await patch({
      name: form.name, reference: form.reference || null, merchant_reference: form.merchant_reference || null, description: form.description.trim() ? form.description : null,
      ...(moved ? { ...form.cl, category_id: form.cl.category_id || null, subcategory_id: form.cl.subcategory_id || null, grade: form.cl.grade || null } : {}), brand: form.brand.trim() || null, can_be_sold: form.can_be_sold, can_be_purchased: form.can_be_purchased, sell_price: n(form.sell_price), currency: form.currency, barcode: form.barcode || null,
      tva_vente: n(form.tva_vente), tva_achat: n(form.tva_achat),
      // packaging sent only when a person chose another one (an older sheet stays editable, nothing is converted)
      ...(isGoods(form.cl.product_type) && form.unit_id !== (product.unit?.id ?? "") ? { unit_id: form.unit_id || null } : {}),
      // hidden fields are never sent back: they would erase the stored values
      ...(seeBuy ? { buy_price: n(form.buy_price), buy_price_currency: form.buy_price_currency, sku: form.sku || null, origin: form.origin || null, internal_notes: form.internal_notes || null } : {}),
    }, "Fiche enregistrée.")
    if (json) { json.subcategory = lists.categories.find(c => c.id === json.subcategory_id) ?? (json.subcategory_id === product.subcategory?.id ? product.subcategory : null); setProduct(p => ({ ...p, ...json })); setForm(toForm({ ...product, ...json })); setEditing(false); router.refresh() }
  }
  async function saveMissing(body: MissingPatch) {
    const json = await patch({ ...body }, "Fiche enregistrée.")
    if (json) { setProduct(p => ({ ...p, to_complete: json.to_complete, missing_info: json.missing_info })); router.refresh() }
    return !!json
  }
  async function saveThreshold() {
    setBusy(true); setError(null); setDone(null)
    const r = await stockOp("seuil.modifier", { product_id: product.id, min_stock: min, alert })
    setBusy(false)
    if (r.ok) { setDone("Seuil enregistré."); router.refresh() } else setError(r.error)
  }
  // one folder per company: 245 sheets have the same id in both companies, their photos and documents must never meet
  const folder = `${props.schema}/${product.id}`
  async function store(file: File, path: string) {
    const bucket = createClient().storage.from("product-documents")
    const { error: e } = await bucket.upload(path, file, { upsert: false })
    if (e) throw new Error(e.message)
    return bucket.getPublicUrl(path).data.publicUrl
  }
  async function addDocument(file: File) {
    setBusy(true); setError(null); setDone(null)
    try {
      const url = await store(file, `${folder}/${Date.now()}-${file.name.normalize("NFD").replace(/[^\w.-]+/g, "_")}`)
      const res = await fetch(`/api/stock/produits/${product.id}/documents`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ type: docType, name: file.name, url, file_size: file.size }) })
      const doc = await res.json()
      if (!res.ok) throw new Error(doc.error)
      setDocuments(d => [doc as Doc, ...d]); setDone("Document ajouté.")
    } catch (e) { setError(`Document non ajouté : ${e instanceof Error ? e.message : "erreur"}`) } finally { setBusy(false); if (fileRef.current) fileRef.current.value = "" }
  }
  async function addImage(file: File) {
    setBusy(true); setError(null)
    try {
      const url = await store(file, `${folder}/photo-${Date.now()}.${(file.name.split(".").pop() ?? "jpg").replace(/[^\w]/g, "")}`)
      if (await patch({ image_url: url }, "Photo enregistrée.")) setProduct(p => ({ ...p, image_url: url }))
    } catch (e) { setError(`Photo non enregistrée : ${e instanceof Error ? e.message : "erreur"}`) } finally { setBusy(false) }
  }
  async function removeDocument(doc: Doc) {
    if (!window.confirm(`Supprimer définitivement « ${doc.name} » ?`)) return
    const res = await fetch(`/api/stock/produits/${product.id}/documents/${doc.id}`, { method: "DELETE" })
    if (res.ok) setDocuments(d => d.filter(x => x.id !== doc.id)); else setError("Document non supprimé")
  }
  async function removeProduct() {
    setBusy(true); setError(null)
    const res = await fetch(`/api/stock/produits/${product.id}`, { method: "DELETE" })
    if (res.ok) return router.push(`/${locale}/stock/produits`)
    const json = await res.json().catch(() => ({}))
    setError(json.error ?? "Suppression impossible")
    setBusy(false); setConfirmDelete(false)
  }

  async function confirmed() {
    const what = ask!
    const json = await patch({ is_active: what === "on" }, what === "on" ? "Fiche réactivée." : "Fiche désactivée. Son historique est conservé.")
    setAsk(null)
    if (json) { setProduct(p => ({ ...p, is_active: json.is_active })); router.refresh() }
  }
  const rule = gradeRule(lists.categories, product.category?.id ?? "", product.subcategory?.id ?? "")
  const state = product.merged_into ? "sans" as const : packagingState(product.product_type, product.unit?.kind, product.packaging, product.unit?.name)
  const oldUnit = !product.unit?.kind && product.unit && product.unit.name !== packaging ? product.unit.name : null

  const text = (k: "reference" | "merchant_reference" | "barcode" | "sku" | "origin", feminine = false, placeholder = "") =>
    editing ? <input className={input} value={form[k]} placeholder={placeholder} onChange={e => f(k, e.target.value)} /> : product[k] || <Missing f={feminine} />
  const money = (k: "sell_price" | "buy_price", c: "currency" | "buy_price_currency") => <span className="flex gap-2"><input type="number" min="0" step="any" className={input} value={form[k]} onChange={e => f(k, e.target.value)} /><select aria-label="Devise" className={`${input} !w-24`} value={form[c]} onChange={e => f(c, e.target.value)}>{["GNF", "USD", "EUR"].map(x => <option key={x}>{x}</option>)}</select></span>
  const link = "inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg border border-gray-200 bg-white text-gray-700 hover:bg-gray-50 shadow-sm"
  const threshold = product.min_stock ?? DEFAULT_THRESHOLD, followed = product.min_stock != null || registry.some(r => !r.depot.startsWith("Livraison directe")), low = goods && followed && availability.totals.physique <= threshold && product.min_stock_alert !== false

  return (
    <div className="space-y-4">
      <nav className="flex items-center gap-1.5 text-sm text-gray-500"><Link href={`/${locale}/stock/produits`} className="hover:text-blue-700">Catalogue</Link><ChevronRight className="w-3.5 h-3.5" /><span className="text-gray-800">{product.product_code ?? "Produit"}</span></nav>
      <div className="flex flex-wrap items-start gap-4">
        <div className="relative w-16 h-16 rounded-xl bg-blue-50 border border-gray-200 flex items-center justify-center overflow-hidden flex-shrink-0">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {product.image_url ? <img src={product.image_url} alt="" className="w-full h-full object-cover" /> : <Package className="w-7 h-7 text-blue-400" />}
        </div>
        <div className="flex-1 min-w-[260px]">
          {editing ? <input aria-label="Désignation" className={`${input} text-lg font-bold`} value={form.name} onChange={e => f("name", e.target.value)} /> : <h1 className="text-2xl font-bold text-gray-900">{product.name}</h1>}
          <p className="text-sm text-gray-600 mt-0.5">{[product.product_code, product.brand, packaging, product.grade, TYPE_LABEL[product.product_type ?? "storable"], product.merged_into ? "Fiche fusionnée" : product.is_active ? null : "Fiche inactive"].filter(Boolean).join(" · ")}</p>
          {manage && <><button type="button" className="text-xs text-blue-700 hover:underline mt-1" disabled={busy} onClick={() => imageRef.current?.click()}>{product.image_url ? "Changer la photo" : "Ajouter une photo"}</button>
            <input ref={imageRef} type="file" accept="image/*" className="hidden" onChange={e => { if (e.target.files?.[0]) addImage(e.target.files[0]) }} /></>}
        </div>
        <div className="flex flex-wrap gap-2">
          {editing ? <><Button variant="secondary" onClick={() => { setForm(toForm(product)); setEditing(false); setError(null) }}>Annuler les modifications</Button><Button disabled={busy || !form.name.trim()} onClick={save}><Save className="w-4 h-4" /> {busy ? "Enregistrement…" : "Enregistrer"}</Button></> : <>
            {goods && (can("stock.inventaire") || can("stock.inventaire_valider")) && <Link className={link} href={`/${locale}/stock/inventaire`}><ClipboardList className="w-4 h-4" /> Consulter les inventaires</Link>}
            {manage && <Button onClick={() => { setDone(null); setError(null); setEditing(true); if (tab !== "prix") open("general") }}><Pencil className="w-4 h-4" /> Modifier la fiche</Button>}
          </>}
        </div>
      </div>
      {error && <p role="alert" className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-4 py-2.5">{error}</p>}
      {done && <p role="status" className="text-sm text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-4 py-2.5">{done}</p>}

      {props.keptBy && <p className="text-sm text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-4 py-2.5" data-testid="merged-banner">Fiche en double, fusionnée{product.merged_at && <> le {dateFr(product.merged_at)}</>} dans <Link className="font-medium text-blue-700 hover:underline" href={`/${locale}/stock/produits/${props.keptBy.id}`}>{[props.keptBy.product_code, props.keptBy.name].filter(Boolean).join(" - ")}</Link>. Son stock et ses réservations sont sur cette fiche. Ses documents et ses anciens mouvements restent consultables ici.</p>}
      {props.former.length > 0 && <p className="text-sm text-gray-700 bg-gray-50 border border-gray-200 rounded-lg px-4 py-2.5" data-testid="former-sheets">Regroupe {props.former.length > 1 ? "les anciennes fiches" : "l'ancienne fiche"} {props.former.map((x, i) => <span key={x.id}>{i > 0 && ", "}<Link className="font-medium text-blue-700 hover:underline" href={`/${locale}/stock/produits/${x.id}?onglet=fiche`}>{x.product_code ?? x.name}</Link></span>)}, avec {props.former.length > 1 ? "leurs mouvements" : "ses mouvements"} d&apos;avant la fusion.</p>}

      {goods && <AvailabilityCards values={availability.totals} onOpen={() => open("stock")}
        extra={valuation ? { label: "Valeur du stock", value: valuation.cump == null ? "Non valorisé" : `${Math.round(valuation.cump * valuation.valued).toLocaleString("fr")} ${currency}`, hint: "Au coût moyen (CUMP)" } : undefined} />}

      <MissingInfo toComplete={!!product.to_complete} missing={product.missing_info} canManage={manage} busy={busy} onSave={saveMissing} />

      <div role="tablist" className="flex overflow-x-auto border-b border-gray-200">
        {tabs.map(([k, l]) => <button key={k} role="tab" type="button" aria-selected={tab === k} onClick={() => open(k)} className={cn("px-4 py-2.5 text-sm font-semibold border-b-2 -mb-px whitespace-nowrap", tab === k ? "border-blue-600 text-blue-700" : "border-transparent text-gray-500 hover:text-gray-800")}>{l}</button>)}
      </div>

      {tab === "general" && (
        <div className="grid lg:grid-cols-3 gap-4 items-start">
          <section className="lg:col-span-2 bg-white rounded-xl border border-gray-200 px-5 py-4 grid sm:grid-cols-2 gap-x-8 gap-y-4">
            <Field label="Code interne" hint="Attribué automatiquement, unique">{product.product_code ?? <Missing />}</Field>
            <Field label="Marque">{editing ? <SearchSelect label="Marque" testId="edit-brand" className={input} value={form.brand} options={lists.brands} onChange={v => f("brand", v)} placeholder="Rechercher une marque…" empty="Marque absente de la liste : un Admin peut l'ajouter dans les paramètres." /> : product.brand || <Missing f />}</Field>
            {editing ? <div className="sm:col-span-2 grid sm:grid-cols-2 gap-x-8 gap-y-4"><ClassementFields lists={lists} value={form.cl} onChange={c => { f("cl", c); setError(null) }} className={`${input} mt-1 font-normal text-gray-900`} labelClass="block text-xs font-semibold text-gray-600" keep={[product.category, product.subcategory]} /></div> : <>
              <Field label="Type d'article">{TYPE_LABEL[product.product_type ?? "storable"]}</Field>
              <Field label="Catégorie">{product.category?.name ?? <Missing f />}</Field>
              {(product.subcategory || lists.categories.some(c => c.parent_id === product.category?.id)) && <Field label="Sous-catégorie">{product.subcategory?.name ?? <Missing f />}</Field>}
              {(product.grade || rule) && <Field label={rule ? GRADE[rule.list].label : "Grade"}>{product.grade ?? (product.grade_na ? "Non applicable" : <Missing />)}</Field>}</>}
            {isGoods(editing ? form.cl.product_type : product.product_type) && <Field label="Conditionnement" hint={editing ? "Une fiche = un conditionnement. Aucune quantité n'est convertie" : "Stock, achats et ventes se comptent en nombre de conditionnements"}>
              {editing ? <select className={input} data-testid="packaging-select" value={form.unit_id} onChange={e => f("unit_id", e.target.value)}>
                {!product.unit?.kind && <option value={product.unit?.id ?? ""}>{state === "a_confirmer" ? `Ancienne valeur « ${packaging ?? product.unit?.name} », à confirmer` : "À renseigner"}</option>}{product.unit?.kind && !packagings.some(p => p.id === product.unit!.id) && <option value={product.unit.id}>{product.unit.name} (désactivé)</option>}{packagings.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
                : <>{packaging ?? (state === "a_confirmer" ? product.unit?.name : <Missing />)}{state === "a_confirmer" && <span className="block text-xs text-amber-700" data-testid="packaging-check">Ancienne valeur à confirmer{oldUnit && packaging && <>, ancienne unité « {oldUnit} »</>}. {manage && "Modifiez la fiche et choisissez le conditionnement exact."}</span>}{product.packaging_status === "a_valider" && <span className="block text-xs text-amber-700">À valider par un Manager avant utilisation{canValidatePackaging && <button type="button" data-testid="validate-packaging" className="ml-2 text-blue-700 hover:underline" onClick={async () => { if (await patch({ validate_packaging: true }, "Conditionnement validé.")) setProduct(p => ({ ...p, packaging_status: "valide" })) }}>Valider</button>}</span>}</>}</Field>}
            <Field label="Référence commerciale" hint="Facultative : seulement si une référence existe. Imprimée sur les devis et factures">{text("reference", true)}</Field>
            <Field label="Référence du fabricant" hint="Visible des clients">{text("merchant_reference", true)}</Field>
            <Field label="Code-barres">{text("barcode")}</Field>
            <Field label="Proposé dans les achats" hint="Si non, la fiche n'apparaît plus dans les commandes fournisseurs">{editing ? <label className="inline-flex gap-2"><input type="checkbox" checked={form.can_be_purchased} onChange={e => f("can_be_purchased", e.target.checked)} /> Oui</label> : product.can_be_purchased === false ? "Non" : "Oui"}</Field>
            <Field label="Destiné à la vente" hint="Information seulement : ne bloque ni une vente ni une sortie de stock">{editing ? <label className="inline-flex gap-2"><input type="checkbox" checked={form.can_be_sold} onChange={e => f("can_be_sold", e.target.checked)} /> Oui</label> : product.can_be_sold === false ? "Non" : "Oui"}</Field>
            <div className="sm:col-span-2"><Field label="Description" hint={DESCRIPTION_HINT}>{editing ? <textarea aria-label="Description" data-testid="edit-description" rows={3} className={`${input} placeholder:text-gray-400`} placeholder={DESCRIPTION_EXAMPLE} value={form.description} onChange={e => f("description", e.target.value)} /> : product.description ? <span className="whitespace-pre-wrap">{product.description}</span> : <Missing f />}</Field></div>
          </section>
          <div className="space-y-4">
            {goods && <section className="bg-white rounded-xl border border-gray-200 px-5 py-4 text-sm">
              <h3 className="font-semibold text-gray-900 mb-1">Stock par dépôt</h3>
              <ul className="divide-y divide-gray-100">{availability.depots.map(d => <li key={d.id} className="flex justify-between py-1.5"><span>{d.name}</span><span className="font-medium tabular-nums">{d.quantity.toLocaleString("fr")}</span></li>)}</ul>
            </section>}
            {seeBuy && <section className="bg-white rounded-xl border border-gray-200 px-5 py-4 space-y-3">
              <h3 className="font-semibold text-gray-900 flex items-center gap-2 text-sm"><Lock className="w-3.5 h-3.5 text-gray-500" /> Informations internes</h3>
              <Field label="SKU">{text("sku")}</Field><Field label="Pays d'origine">{text("origin")}</Field>
              <Field label="Notes internes (jamais imprimées)">{editing ? <textarea rows={3} className={input} value={form.internal_notes} onChange={e => f("internal_notes", e.target.value)} /> : product.internal_notes ? <span className="whitespace-pre-wrap">{product.internal_notes}</span> : <span className="text-gray-400">Aucune</span>}</Field>
            </section>}
            {(manage || canDelete) && !editing && <section className="bg-white rounded-xl border border-gray-200 px-5 py-4 text-sm space-y-2">
              <h3 className="font-semibold text-gray-900">Statut de la fiche : {product.is_active ? "active" : "inactive"}</h3>
              {!product.is_active ? <p className="text-gray-600">Elle n&apos;est plus proposée dans les nouveaux documents. Son historique est conservé.</p>
                : props.blockers.length > 0 ? <div className="text-gray-600"><p>Désactivation impossible pour le moment :</p><ul className="list-disc pl-5">{props.blockers.map(b => <li key={b}>{b}</li>)}</ul></div>
                : <p className="text-gray-600">Sans stock ni opération en cours : elle peut être désactivée.</p>}
              {manage && (product.is_active ? <Button size="sm" variant="secondary" disabled={busy || props.blockers.length > 0} onClick={() => setAsk("off")}>Désactiver la fiche</Button> : <Button size="sm" variant="secondary" disabled={busy} onClick={() => setAsk("on")}>Réactiver la fiche</Button>)}
              {canMerge && <p><Link className="text-blue-700 hover:underline inline-flex items-center gap-1" href={`/${locale}/stock/produits/fusion?garder=${product.id}`}><Merge className="w-3.5 h-3.5" /> Fusionner un doublon dans cette fiche</Link></p>}
              {canDelete && (props.neverUsed ? <button type="button" className="text-xs text-red-600 hover:underline flex items-center gap-1" onClick={() => setConfirmDelete(true)}><Trash2 className="w-3.5 h-3.5" /> Supprimer la fiche, jamais utilisée</button> : <p className="text-xs text-gray-500">Cette fiche a déjà été utilisée : elle ne peut pas être supprimée.</p>)}
            </section>}
          </div>
        </div>
      )}

      {tab === "prix" && (
        <PricesTab productId={product.id} locale={locale} currency={currency} seeBuy={seeBuy} last={last} valuation={valuation} sell={product.sell_price == null ? null : Number(product.sell_price)} sellCurrency={product.currency} buy={product.buy_price == null ? null : Number(product.buy_price)} buyCurrency={product.buy_price_currency ?? product.currency}>
          {editing ? <section className="bg-white rounded-xl border border-gray-200 px-5 py-4 grid sm:grid-cols-2 gap-x-8 gap-y-4">
            <Field label="Prix de vente indicatif (HT)">{money("sell_price", "currency")}</Field>
            {seeBuy && <Field label="Prix d'achat indicatif (HT)" hint="Repère saisi à la main, sans effet sur le coût moyen">{money("buy_price", "buy_price_currency")}</Field>}
            <Field label="TVA à la vente (%)" hint="Information seulement, sans effet sur les documents"><input type="number" min="0" step="any" className={input} value={form.tva_vente} onChange={e => f("tva_vente", e.target.value)} /></Field>
            <Field label="TVA à l'achat (%)" hint="Information seulement, sans effet sur les documents"><input type="number" min="0" step="any" className={input} value={form.tva_achat} onChange={e => f("tva_achat", e.target.value)} /></Field>
          </section> : <div className="text-sm text-gray-600"><p>TVA : elle se décide sur chaque document, selon la société et l&apos;opération. La fiche produit n&apos;impose aucun taux.</p>
            {(product.tva_vente != null || product.tva_achat != null) && <p className="text-xs text-gray-500 mt-0.5">Ancienne valeur enregistrée sur la fiche, sans effet sur les calculs : {[product.tva_vente != null && `vente ${Number(product.tva_vente)} %`, product.tva_achat != null && `achat ${Number(product.tva_achat)} %`].filter(Boolean).join(", ")}.</p>}</div>}
        </PricesTab>
      )}

      {tab === "stock" && goods && (
        <div className="grid lg:grid-cols-3 gap-4 items-start">
          <section className="lg:col-span-2 bg-white rounded-xl border border-gray-200 px-5 py-4"><AvailabilityBreakdown d={availability} locale={locale} /></section>
          <div className="space-y-4">
            <section className="bg-white rounded-xl border border-gray-200 px-5 py-4 text-sm space-y-2">
              <h3 className="font-semibold text-gray-900">Seuil minimum</h3>
              <p className={low ? "text-amber-700 font-medium" : "text-gray-600"}>{low ? `Seuil atteint : ${availability.totals.physique.toLocaleString("fr")} en stock pour un seuil de ${threshold}${product.min_stock == null ? " (par défaut)" : ""}` : `Seuil de ${threshold}${product.min_stock == null ? " (par défaut)" : ""}${product.min_stock_alert === false ? ", alerte désactivée" : !followed ? ", non suivi tant qu'aucun stock n'est entré" : ", stock au-dessus"}`}</p>
              {can("stock.seuils") && <div className="flex flex-wrap items-center gap-2"><input aria-label="Seuil minimum" type="number" min="0" step="any" placeholder="20" className="w-24 px-3 py-1.5 border border-gray-200 rounded-lg" value={min} onChange={e => setMin(e.target.value)} /><label className="inline-flex items-center gap-1.5"><input type="checkbox" checked={alert} onChange={e => setAlert(e.target.checked)} /> Alerter</label><Button size="sm" variant="secondary" disabled={busy} onClick={saveThreshold}>Enregistrer</Button></div>}
              <p className="text-xs text-gray-500">Une alerte prévient l&apos;équipe. Aucun achat n&apos;est lancé automatiquement.</p>
            </section>
            {can("stock.inventaire") && <section className="bg-white rounded-xl border border-gray-200 px-5 py-4 text-sm space-y-2">
              <h3 className="font-semibold text-gray-900">Corriger une quantité</h3>
              <p className="text-gray-600">Le stock ne se modifie pas directement : un comptage est justifié, puis validé par un autre Admin.</p>
              <Link className={link} href={`/${locale}/stock/inventaire?nouveau=1&produit=${product.id}`}><ClipboardList className="w-4 h-4" /> Compter ce produit</Link>
              {can("stock.inventaire_valider") && <Link className={link} href={`/${locale}/stock/inventaire/ajustement?produit=${product.id}`}><SlidersHorizontal className="w-4 h-4" /> Proposer un ajustement</Link>}
            </section>}
          </div>
        </div>
      )}

      {tab === "fiche" && goods && <StockCard rows={registry} warehouses={warehouses} availability={availability} locale={locale} currency={currency} seeValue={!!valuation} initialDepot={initialDepot} />}

      {tab === "documents" && (
        <section className="bg-white rounded-xl border border-gray-200 px-5 py-4 space-y-4 text-sm">
          {manage && <div className="flex flex-wrap items-center gap-2">
            <select aria-label="Type de document" className={`${input} !w-64`} value={docType} onChange={e => setDocType(e.target.value)}>{DOC_TYPES.map(d => <option key={d.value} value={d.value}>{d.label}</option>)}</select>
            <Button variant="secondary" disabled={busy} onClick={() => fileRef.current?.click()}><Upload className="w-4 h-4" /> {busy ? "Envoi…" : "Ajouter un document"}</Button>
            <input ref={fileRef} type="file" accept=".pdf,.doc,.docx,.xls,.xlsx,.png,.jpg,.jpeg" className="hidden" onChange={e => { if (e.target.files?.[0]) addDocument(e.target.files[0]) }} />
          </div>}
          {!documents.length && <p className="text-gray-500">Aucun document joint à cette fiche. Les bons de réception et de livraison s&apos;ouvrent depuis la fiche de stock.</p>}
          <ul className="divide-y divide-gray-100">{documents.map(d => (
            <li key={d.id} className="flex items-center gap-3 py-2.5"><FileText className="w-4 h-4 text-gray-400" />
              <span className="flex-1 min-w-0"><span className="block font-medium truncate">{d.name}</span><span className="text-xs text-gray-500">{DOC_TYPES.find(t => t.value === d.type)?.label ?? "Document"}, ajouté le {dateFr(d.created_at)}</span></span>
              <a href={d.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-blue-700 hover:underline"><Download className="w-4 h-4" /> Ouvrir</a>
              {manage && <button type="button" className="text-red-600 hover:underline" onClick={() => removeDocument(d)}>Supprimer</button>}</li>))}</ul>
        </section>
      )}

      <Modal open={!!ask} onClose={() => setAsk(null)} title={ask === "on" ? "Réactiver la fiche ?" : "Désactiver la fiche ?"}>
        <p className="text-sm text-gray-700">{ask === "on" ? "Elle sera de nouveau proposée dans les documents." : "Elle ne sera plus proposée dans les nouveaux documents. Son historique est conservé et elle peut être réactivée."}</p>
        <div className="flex justify-end gap-2 mt-5"><Button variant="secondary" onClick={() => setAsk(null)}>Revenir</Button><Button disabled={busy} onClick={confirmed}>{ask === "on" ? "Réactiver" : "Désactiver"}</Button></div>
      </Modal>
      <Modal open={confirmDelete} onClose={() => setConfirmDelete(false)} title="Supprimer la fiche ?">
        <p className="text-sm text-gray-700">« {product.name} » n&apos;a jamais été utilisée. Elle sera supprimée définitivement.</p>
        <div className="flex justify-end gap-2 mt-5"><Button variant="secondary" onClick={() => setConfirmDelete(false)}>Fermer</Button><Button variant="danger" disabled={busy} onClick={removeProduct}>Supprimer</Button></div>
      </Modal>
    </div>
  )
}
