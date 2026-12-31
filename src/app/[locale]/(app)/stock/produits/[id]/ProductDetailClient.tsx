"use client"

import { useRef, useState, type ReactNode } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { ChevronRight, ClipboardList, Download, FileText, Merge, Package, Pencil, Power, ShoppingCart, SlidersHorizontal, SquarePen, Trash2, Upload } from "lucide-react"
import { createClient } from "@/lib/supabase/client"
import { cn, formatCurrency } from "@/lib/utils"
import { Button } from "@/components/ui/Button"
import { Modal } from "@/components/ui/Modal"
import { InfoTip } from "@/components/ui/InfoTip"
import { ActionMenu, type MenuAction } from "@/components/ui/ActionMenu"
import { dateFr } from "@/components/ui/DataTable"
import { usePerms } from "@/components/PermissionsProvider"
import MissingInfo, { type MissingPatch } from "@/components/stock/MissingInfo"
import { SheetAvailability, SheetFigures } from "@/components/stock/Availability"
import { stockOp } from "@/lib/stock-ops-client"
import ProductEditForm from "@/components/stock/ProductEditForm"
import { GRADE, gradeRule, type CatalogLists } from "@/lib/catalog-refs"
import { TYPE_LABEL, isGoods, isStocked, packagingState } from "@/lib/product-labels"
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

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <div className="min-w-0"><dt className="text-xs text-gray-500">{label}</dt><dd className="text-sm font-medium text-gray-900 break-words">{children}</dd></div>
}
const Missing = ({ f }: { f?: boolean }) => <span className="font-normal text-gray-400">{f ? "Non renseignée" : "Non renseigné"}</span>

export default function ProductDetailClient(props: ProductProps) {
  const { availability, registry, warehouses, lists, packagings, locale, currency, canValidatePackaging, last, valuation, initialDepot } = props
  const router = useRouter()
  // Display only (D2): every action is checked again by the API
  const { can } = usePerms()
  const manage = can("produits.gerer") && !props.product.merged_into, canMerge = can("catalogue.fusion") && !props.product.merged_into, seeBuy = can("produits.prix_achat"), canDelete = can("suppression") && !props.product.merged_into
  const [product, setProduct] = useState(props.product)
  const [documents, setDocuments] = useState(props.documents)
  const [editing, setEditing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [report, setReport] = useState(0)   // « Signaler des informations manquantes »: each click opens a new draft
  const [ask, setAsk] = useState<null | "off" | "on">(null)
  const [docType, setDocType] = useState("technical_sheet")
  const [min, setMin] = useState(product.min_stock == null ? "" : String(product.min_stock))
  const [alert, setAlert] = useState(product.min_stock_alert !== false)
  const fileRef = useRef<HTMLInputElement>(null), imageRef = useRef<HTMLInputElement>(null)
  // a consumable is a physical article (brand, packaging) that is not followed in stock: only its former movements, if any, stay readable
  const goods = isGoods(product.product_type), stocked = isStocked(product.product_type), moved = stocked || (goods && registry.length > 0)
  const packaging = product.packaging === "Autre" ? product.packaging_other : product.packaging
  // a discount has no price of its own: the tab only exists when an older one was stored
  const priced = product.product_type !== "discount" || product.sell_price != null || (seeBuy && product.buy_price != null)
  const tabs = ([["general", "Aperçu"], ...(priced ? [["prix", valuation ? "Prix et valorisation" : "Prix"]] : []), ...(stocked ? [["stock", "Disponibilité"]] : []), ...(moved ? [["fiche", "Fiche de stock"]] : []), ["documents", documents.length ? `Documents (${documents.length})` : "Documents"]]) as [Tab, string][]
  const [tab, setTab] = useState<Tab>((tabs.find(t => t[0] === props.initialTab)?.[0]) ?? "general")
  const open = (t: Tab) => { setTab(t); window.history.replaceState(null, "", `?onglet=${t}`) }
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
  async function save(body: Record<string, unknown>) {
    const json = await patch(body, "Fiche enregistrée.")
    if (json) { json.subcategory = lists.categories.find(c => c.id === json.subcategory_id) ?? (json.subcategory_id === product.subcategory?.id ? product.subcategory : null); setProduct(p => ({ ...p, ...json })); setEditing(false); router.refresh() }
  }
  async function togglePurchase() {
    const next = product.can_be_purchased === false
    if (await patch({ can_be_purchased: next }, next ? "Produit de nouveau proposé dans les commandes fournisseurs." : "Produit retiré des nouvelles commandes fournisseurs.")) { setProduct(p => ({ ...p, can_be_purchased: next })); router.refresh() }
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

  // Older fields that the form no longer asks for: kept, shown only when they hold something
  const older = ([
    ["Référence du fabricant", product.merchant_reference], ["Code-barres", product.barcode],
    ...(seeBuy ? [["SKU", product.sku], ["Pays d'origine", product.origin], ["Notes internes (jamais imprimées)", product.internal_notes]] : []),
    ["Destiné à la vente", product.can_be_sold === false ? "Non (information seulement)" : null],
    ["TVA enregistrée sur la fiche", [product.tva_vente != null && `vente ${Number(product.tva_vente)} %`, product.tva_achat != null && `achat ${Number(product.tva_achat)} %`].filter(Boolean).join(", ") || null],
  ] as [string, string | null][]).filter(([, x]) => x)
  const actions: MenuAction[] = [
    ...(manage ? [
      product.is_active ? { label: "Désactiver la fiche", icon: <Power className="w-4 h-4" />, run: () => setAsk("off"), off: props.blockers.length > 0 && <>Impossible pour le moment :{props.blockers.map(b => <span key={b} className="block">- {b}</span>)}</> } : { label: "Réactiver la fiche", icon: <Power className="w-4 h-4" />, run: () => setAsk("on") },
      ...(product.product_type !== "discount" ? [{ label: product.can_be_purchased === false ? "Proposer de nouveau dans les achats" : "Ne plus proposer dans les achats", icon: <ShoppingCart className="w-4 h-4" />, run: togglePurchase }] : []),
      ...(!product.to_complete && !product.missing_info ? [{ label: "Signaler des informations manquantes", icon: <SquarePen className="w-4 h-4" />, run: () => setReport(x => x + 1) }] : [])] : []),
    ...(canMerge ? [{ label: "Fusionner un doublon dans cette fiche", icon: <Merge className="w-4 h-4" />, run: () => router.push(`/${locale}/stock/produits/fusion?garder=${product.id}`) }] : []),
    ...(canDelete ? [{ label: "Supprimer la fiche", icon: <Trash2 className="w-4 h-4" />, danger: true, run: () => setConfirmDelete(true), off: !props.neverUsed && "Déjà utilisée : elle peut seulement être désactivée" }] : []),
  ]
  const link = "inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg border border-gray-200 bg-white text-gray-700 hover:bg-gray-50 shadow-sm"
  const threshold = product.min_stock ?? DEFAULT_THRESHOLD, followed = product.min_stock != null || registry.some(r => !r.depot.startsWith("Livraison directe")), low = stocked && followed && availability.totals.physique <= threshold && product.min_stock_alert !== false

  return (
    <div className="space-y-4">
      <nav className="flex items-center gap-1.5 text-sm text-gray-500"><Link href={`/${locale}/stock/produits`} className="hover:text-blue-700">Catalogue</Link><ChevronRight className="w-3.5 h-3.5" /><span className="text-gray-800">{product.product_code ?? "Produit"}</span></nav>
      <div className="flex flex-wrap items-start gap-4">
        <div className="relative w-16 h-16 rounded-xl bg-blue-50 border border-gray-200 flex items-center justify-center overflow-hidden flex-shrink-0">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {product.image_url ? <img src={product.image_url} alt="" className="w-full h-full object-cover" /> : <Package className="w-7 h-7 text-blue-400" />}
        </div>
        <div className="flex-1 min-w-[260px]">
          <h1 className="text-2xl font-bold text-gray-900 break-words">{product.name}</h1>
          <p className="flex flex-wrap items-center gap-1.5 mt-1 text-sm font-medium text-gray-800" data-testid="identite">
            {[product.product_code, product.brand, product.grade, packaging ?? (state === "a_confirmer" ? product.unit?.name : null)].filter(Boolean).map(x => <span key={x} className="px-2 py-0.5 rounded-md bg-gray-100">{x}</span>)}
            {product.product_type && product.product_type !== "storable" && <span className="px-2 py-0.5 rounded-md bg-blue-50 text-blue-700">{TYPE_LABEL[product.product_type]}</span>}
            {(product.merged_into || !product.is_active) && <span className="px-2 py-0.5 rounded-md bg-amber-100 text-amber-900">{product.merged_into ? "Fiche fusionnée" : "Fiche inactive"}</span>}
            {product.can_be_purchased === false && product.product_type !== "discount" && <span className="px-2 py-0.5 rounded-md bg-amber-100 text-amber-900">Non proposé dans les achats</span>}</p>
          {manage && !editing && <><button type="button" className="text-xs text-blue-700 hover:underline mt-1" disabled={busy} onClick={() => imageRef.current?.click()}>{product.image_url ? "Changer la photo" : "Ajouter une photo"}</button>
            <input ref={imageRef} type="file" accept="image/*" className="hidden" onChange={e => { if (e.target.files?.[0]) addImage(e.target.files[0]) }} /></>}
        </div>
        {!editing && <div className="relative flex flex-wrap gap-2">
          {stocked && (can("stock.inventaire") || can("stock.inventaire_valider")) && <Link className={link} href={`/${locale}/stock/inventaire`}><ClipboardList className="w-4 h-4" /> Consulter les inventaires</Link>}
          <ActionMenu items={actions} disabled={busy} />
          {manage && <Button onClick={() => { setDone(null); setError(null); setEditing(true) }}><Pencil className="w-4 h-4" /> Modifier la fiche</Button>}
        </div>}
      </div>
      {error && !editing && <p role="alert" className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-4 py-2.5">{error}</p>}
      {done && <p role="status" className="text-sm text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-4 py-2.5">{done}</p>}

      {props.keptBy && <p className="text-sm text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-4 py-2.5" data-testid="merged-banner">Fiche en double, fusionnée{product.merged_at && <> le {dateFr(product.merged_at)}</>} dans <Link className="font-medium text-blue-700 hover:underline" href={`/${locale}/stock/produits/${props.keptBy.id}`}>{[props.keptBy.product_code, props.keptBy.name].filter(Boolean).join(" - ")}</Link>. Son stock et ses réservations sont sur cette fiche. Ses documents et ses anciens mouvements restent consultables ici.</p>}
      {props.former.length > 0 && <p className="text-sm text-gray-700 bg-gray-50 border border-gray-200 rounded-lg px-4 py-2.5" data-testid="former-sheets">Regroupe {props.former.length > 1 ? "les anciennes fiches" : "l'ancienne fiche"} {props.former.map((x, i) => <span key={x.id}>{i > 0 && ", "}<Link className="font-medium text-blue-700 hover:underline" href={`/${locale}/stock/produits/${x.id}?onglet=fiche`}>{x.product_code ?? x.name}</Link></span>)}, avec {props.former.length > 1 ? "leurs mouvements" : "ses mouvements"} d&apos;avant la fusion.</p>}

      {editing ? <ProductEditForm product={product} lists={lists} packagings={packagings} seeBuy={seeBuy} oldPackaging={state === "a_confirmer" ? packaging ?? product.unit?.name ?? null : null} busy={busy} error={error} onError={setError} onSave={save} onCancel={() => { setEditing(false); setError(null) }} /> : <>
      <SheetFigures values={stocked ? availability.totals : null} price={product.product_type === "discount" && product.sell_price == null ? null : product.sell_price == null ? "Non renseigné" : formatCurrency(Number(product.sell_price), product.currency)} onOpen={() => open("stock")} />

      <MissingInfo key={report} startOpen={report > 0} toComplete={!!product.to_complete} missing={product.missing_info} canManage={manage} busy={busy} onSave={async b => { const ok = await saveMissing(b); if (ok) setReport(0); return ok }} />

      <div role="tablist" className="flex overflow-x-auto border-b border-gray-200">
        {tabs.map(([k, l]) => <button key={k} role="tab" type="button" aria-selected={tab === k} onClick={() => open(k)} className={cn("px-3 sm:px-4 py-2 text-sm font-semibold border-b-2 -mb-px whitespace-nowrap", tab === k ? "border-blue-600 text-blue-700" : "border-transparent text-gray-500 hover:text-gray-800")}>{l}</button>)}
      </div>

      {tab === "general" && (
        <div className="grid lg:grid-cols-3 gap-4 items-start">
          <section className="lg:col-span-2 bg-white rounded-xl border border-gray-200 px-5 py-4 space-y-4">
            <dl className="grid grid-cols-2 md:grid-cols-3 gap-x-6 gap-y-3" data-testid="apercu">
              <Field label="Type d'article">{TYPE_LABEL[product.product_type ?? "storable"]}</Field>
              <Field label="Catégorie">{product.category?.name ?? <Missing f />}</Field>
              {(product.subcategory || lists.categories.some(c => c.parent_id === product.category?.id)) && <Field label="Sous-catégorie">{product.subcategory?.name ?? <Missing f />}</Field>}
              {(goods || product.brand) && <Field label="Marque">{product.brand || <Missing f />}</Field>}
              {(product.grade || rule) && <Field label={rule ? GRADE[rule.list].label : "Grade"}>{product.grade ?? (product.grade_na ? "Non applicable" : <Missing />)}</Field>}
              {goods && <Field label="Conditionnement">{packaging ?? (state === "a_confirmer" ? product.unit?.name : <Missing />)}
                {state === "a_confirmer" && <span className="block text-xs font-normal text-amber-700" data-testid="packaging-check">Ancienne valeur à confirmer{oldUnit && packaging && <>, ancienne unité « {oldUnit} »</>}{manage && <InfoTip text="Modifiez la fiche et choisissez le conditionnement exact. Aucune quantité n'est convertie." />}</span>}
                {product.packaging_status === "a_valider" && <span className="block text-xs font-normal text-amber-700">À valider par un Manager avant utilisation{canValidatePackaging && <button type="button" data-testid="validate-packaging" className="ml-2 text-blue-700 hover:underline" onClick={async () => { if (await patch({ validate_packaging: true }, "Conditionnement validé.")) setProduct(p => ({ ...p, packaging_status: "valide" })) }}>Valider</button>}</span>}</Field>}
              <Field label="Référence commerciale">{product.reference || <Missing f />}</Field>
              <div className="col-span-full"><Field label="Description">{product.description ? <span className="whitespace-pre-wrap font-normal">{product.description}</span> : <Missing f />}</Field></div>
            </dl>
            {older.length > 0 && <details className="border-t border-gray-100 pt-3" data-testid="historique-fiche"><summary className="text-sm font-medium text-blue-700 cursor-pointer">Informations historiques ({older.length})</summary>
              <p className="text-xs text-gray-500 mt-2">Anciennes informations conservées. Elles ne sont plus demandées dans le formulaire.</p>
              <dl className="grid grid-cols-2 md:grid-cols-3 gap-x-6 gap-y-3 mt-2">{older.map(([l, x]) => <Field key={l} label={l}><span className="whitespace-pre-wrap">{x}</span></Field>)}</dl></details>}
          </section>
          {stocked && <section className="bg-white rounded-xl border border-gray-200 px-5 py-4 text-sm">
            <h3 className="font-semibold text-gray-900 mb-1">Stock par dépôt</h3>
            {availability.depots.every(d => !d.quantity) ? <p className="text-gray-500">Aucun stock dans les dépôts.</p>
              : <ul className="divide-y divide-gray-100">{availability.depots.map(d => <li key={d.id} className="flex justify-between gap-3 py-1"><span>{d.name}{(d.kind !== "physical" || !d.active) && <span className="block text-xs text-amber-700">{d.kind !== "physical" ? "Non compté dans le physique" : "Inactif, non compté"}</span>}</span><span className="font-medium tabular-nums">{d.quantity.toLocaleString("fr")}</span></li>)}</ul>}
          </section>}
        </div>
      )}

      {tab === "prix" && <PricesTab productId={product.id} locale={locale} currency={currency} seeBuy={seeBuy} last={last} valuation={valuation} sell={product.sell_price == null ? null : Number(product.sell_price)} sellCurrency={product.currency} buy={product.buy_price == null ? null : Number(product.buy_price)} buyCurrency={product.buy_price_currency ?? product.currency} />}

      {tab === "stock" && stocked && (
        <div className="grid lg:grid-cols-3 gap-4 items-start">
          <div className="lg:col-span-2"><SheetAvailability d={availability} locale={locale} /></div>
          <div className="space-y-4">
            <section className="bg-white rounded-xl border border-gray-200 px-4 py-3 text-sm space-y-2">
              <h3 className="font-semibold text-gray-900">Seuil d&apos;alerte<InfoTip text="Une alerte prévient l'équipe. Aucun achat n'est lancé automatiquement." /></h3>
              <p className={low ? "text-amber-700 font-medium" : "text-gray-600"}>{low ? `Seuil atteint : ${availability.totals.physique.toLocaleString("fr")} en stock pour un seuil de ${threshold}${product.min_stock == null ? " (par défaut)" : ""}` : `Seuil de ${threshold}${product.min_stock == null ? " (par défaut)" : ""}${product.min_stock_alert === false ? ", alerte désactivée" : !followed ? ", non suivi tant qu'aucun stock n'est entré" : ", stock au-dessus"}`}</p>
              {can("stock.seuils") && <div className="flex flex-wrap items-center gap-2"><input aria-label="Seuil d'alerte" type="number" min="0" step="any" placeholder="20" className="w-20 px-3 py-1.5 border border-gray-200 rounded-lg" value={min} onChange={e => setMin(e.target.value)} /><label className="inline-flex items-center gap-1.5"><input type="checkbox" checked={alert} onChange={e => setAlert(e.target.checked)} /> Alerter</label><Button size="sm" variant="secondary" disabled={busy} onClick={saveThreshold}>Enregistrer</Button></div>}
            </section>
            {can("stock.inventaire") && <section className="bg-white rounded-xl border border-gray-200 px-4 py-3 text-sm space-y-2">
              <h3 className="font-semibold text-gray-900">Corriger une quantité<InfoTip text="Le stock ne se modifie pas directement : un comptage est justifié, puis validé par un autre Admin." /></h3>
              <div className="flex flex-wrap gap-2"><Link className={link} href={`/${locale}/stock/inventaire?nouveau=1&produit=${product.id}`}><ClipboardList className="w-4 h-4" /> Compter ce produit</Link>
              {can("stock.inventaire_valider") && <Link className={link} href={`/${locale}/stock/inventaire/ajustement?produit=${product.id}`}><SlidersHorizontal className="w-4 h-4" /> Proposer un ajustement</Link>}</div>
            </section>}
          </div>
        </div>
      )}

      {tab === "fiche" && moved && <StockCard rows={registry} warehouses={warehouses} availability={availability} locale={locale} currency={currency} seeValue={!!valuation} initialDepot={initialDepot} />}

      {tab === "documents" && (
        <section className="bg-white rounded-xl border border-gray-200 px-5 py-4 space-y-3 text-sm">
          {manage && <div className="flex flex-wrap items-center gap-2">
            <select aria-label="Type de document" className={`${input} !w-64`} value={docType} onChange={e => setDocType(e.target.value)}>{DOC_TYPES.map(d => <option key={d.value} value={d.value}>{d.label}</option>)}</select>
            <Button variant="secondary" disabled={busy} onClick={() => fileRef.current?.click()}><Upload className="w-4 h-4" /> {busy ? "Envoi…" : "Ajouter un document"}</Button>
            <input ref={fileRef} type="file" accept=".pdf,.doc,.docx,.xls,.xlsx,.png,.jpg,.jpeg" className="hidden" onChange={e => { if (e.target.files?.[0]) addDocument(e.target.files[0]) }} />
          </div>}
          {!documents.length && <p className="text-gray-500">Aucun document joint.<InfoTip text="Les bons de réception et de livraison s'ouvrent depuis la fiche de stock." /></p>}
          <ul className="divide-y divide-gray-100">{documents.map(d => (
            <li key={d.id} className="flex items-center gap-3 py-2.5"><FileText className="w-4 h-4 text-gray-400" />
              <span className="flex-1 min-w-0"><span className="block font-medium truncate">{d.name}</span><span className="text-xs text-gray-500">{DOC_TYPES.find(t => t.value === d.type)?.label ?? "Document"}, ajouté le {dateFr(d.created_at)}</span></span>
              <a href={d.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-blue-700 hover:underline"><Download className="w-4 h-4" /> Ouvrir</a>
              {manage && <button type="button" className="text-red-600 hover:underline" onClick={() => removeDocument(d)}>Supprimer</button>}</li>))}</ul>
        </section>
      )}
      </>}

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
