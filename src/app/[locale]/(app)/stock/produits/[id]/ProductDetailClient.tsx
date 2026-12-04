"use client"

import { useState, useRef } from "react"
import { useRouter } from "next/navigation"
import Link from "next/link"
import {
  ArrowLeft, Package, TrendingUp, TrendingDown, Warehouse,
  Edit2, Save, X, ChevronRight, BarChart3, ShoppingCart, ShoppingBag,
  FileText, Shield, Upload, Trash2, Download, Lock, Eye, AlertTriangle, SlidersHorizontal,
} from "lucide-react"
import { useTranslations } from "next-intl"
import { createClient } from "@/lib/supabase/client"
import { formatCurrency, formatNumber, formatDate } from "@/lib/utils"
import { Button } from "@/components/ui/Button"
import { usePerms } from "@/components/PermissionsProvider"

interface Product {
  id: string
  name: string
  image_url: string | null
  product_code: string | null
  reference: string | null
  merchant_reference: string | null
  sku: string | null
  origin: string | null
  internal_notes: string | null
  description: string | null
  buy_price: number | null
  buy_price_currency: "GNF" | "USD" | "EUR"
  sell_price: number | null
  currency: "GNF" | "USD" | "EUR"
  is_active: boolean
  can_be_sold?: boolean
  can_be_purchased?: boolean
  product_type?: "consumable" | "service" | "storable" | "discount"
  barcode?: string | null
  /** A4 / M5: packaging of the sheet (closed list), « Autre » validated by a Manager before use */
  packaging?: string | null
  packaging_other?: string | null
  packaging_status?: "valide" | "a_valider" | null
  tva_vente?: number | null
  tva_achat?: number | null
  category: { id: string; name: string; color: string } | null
  unit: { id: string; name: string; type: string } | null
  category_id?: string
  unit_id?: string
  brand?: string | null
  /** Catalogue fiche created with missing information, to complete progressively */
  to_complete?: boolean | null
  /** Missing information, separated by " ; " */
  missing_info?: string | null
}

interface ProductDocument {
  id: string
  type: "technical_sheet" | "safety_data_sheet" | "other"
  name: string
  url: string
  file_size: number | null
  created_at: string
}

interface StockLevel {
  quantity: number
  warehouse: { id: string; name: string } | null
}

interface Move {
  id: string
  type: string
  quantity: number
  date: string
  reference: string | null
  from_warehouse_id: string | null
  to_warehouse_id: string | null
}

interface Props {
  product: Product
  stockLevels: StockLevel[]
  moves: Move[]
  documents: ProductDocument[]
  totalStock: number
  incoming: number
  outgoing: number
  categories: { id: string; name: string; color: string }[]
  units: { id: string; name: string; type: string }[]
  warehouses: { id: string; name: string }[]
  locale: string
  isAdmin: boolean
  /** Active company shown in the top bar, e.g. "GEG Singapour" */
  companyName: string
  /**
   * GEG Guinée only: stock figures, inventory and movements tabs, stock adjustment and document upload
   * (GEG Singapour has no stock in use and the document routes write to GEG Guinée)
   */
  stockEnabled: boolean
  /** M5: Manager or above, may validate a packaging « Autre » */
  canValidatePackaging?: boolean
  /** AR-6: CUMP valuation (only sent to holders of "stock.valeur"). null unit cost = stock not valued yet, never 0 */
  valuation?: { quantity: number; quantityValued: number; unitCost: number | null; currency: string } | null
}

const PACKAGING_OPTIONS = ["1 L", "4 L", "5 L", "20 L", "200 L", "208 L", "Autre"]

type Tab = "general" | "interne" | "prix" | "inventaire" | "documents" | "mouvements"

function formatFileSize(bytes: number | null): string {
  if (!bytes) return ""
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

/** "a ; b ; c" (or one item per line) -> ["a", "b", "c"] */
function splitMissing(text: string | null | undefined): string[] {
  return (text ?? "").split(/\s*;\s*|\r?\n/).map(s => s.trim()).filter(Boolean)
}

export default function ProductDetailClient({
  valuation,
  product: initial, stockLevels, moves, documents: initialDocs,
  totalStock, incoming, outgoing,
  categories, units, warehouses, locale, isAdmin, companyName, stockEnabled, canValidatePackaging = false,
}: Props) {
  const t = useTranslations("produits")
  const router = useRouter()
  // Display only (D2): isAdmin = "produits.gerer" (edit, image, documents); purchase price, SKU and internal
  // notes need "produits.prix_achat" (E5: "reference" is commercial and visible to everyone), the stock
  // value "stock.valeur", the deletion "suppression"
  const { can } = usePerms()
  const seeBuyPrice = can("produits.prix_achat")
  const seeStockValue = can("stock.valeur")
  const canDelete = can("suppression")
  const [product, setProduct] = useState(initial)
  const [editing, setEditing] = useState(false)
  const [saving, setSaving] = useState(false)
  const [tab, setTab] = useState<Tab>("general")
  const [documents, setDocuments] = useState<ProductDocument[]>(initialDocs)
  const [uploading, setUploading] = useState(false)
  const [uploadType, setUploadType] = useState<"technical_sheet" | "safety_data_sheet" | "other">("technical_sheet")
  const [uploadingImage, setUploadingImage] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const imageInputRef = useRef<HTMLInputElement>(null)

  const PRODUCT_TYPES = [
    { value: "consumable", label: t("typeConsommable") },
    { value: "storable", label: t("typeStockable") },
    { value: "service", label: t("typeService") },
    { value: "discount", label: "Remise (jamais de stock, montant négatif autorisé)" },
  ]

  const DOC_TYPES = [
    { value: "technical_sheet", label: t("docFicheTechnique"), icon: FileText, color: "text-blue-600", bg: "bg-blue-50" },
    { value: "safety_data_sheet", label: t("docFicheSDS"), icon: Shield, color: "text-red-600", bg: "bg-red-50" },
    { value: "other", label: t("docAutre"), icon: FileText, color: "text-gray-600", bg: "bg-gray-50" },
  ]

  const [form, setForm] = useState({
    name: initial.name,
    reference: initial.reference ?? "",
    merchant_reference: initial.merchant_reference ?? "",
    brand: initial.brand ?? "",
    sku: initial.sku ?? "",
    origin: initial.origin ?? "",
    internal_notes: initial.internal_notes ?? "",
    description: initial.description ?? "",
    category_id: initial.category?.id ?? "",
    unit_id: initial.unit?.id ?? "",
    product_type: initial.product_type ?? "consumable",
    packaging: initial.packaging ?? "",
    packaging_other: initial.packaging_other ?? "",
    can_be_sold: initial.can_be_sold ?? true,
    can_be_purchased: initial.can_be_purchased ?? true,
    sell_price: String(initial.sell_price ?? ""),
    currency: initial.currency,
    buy_price: String(initial.buy_price ?? ""),
    buy_price_currency: initial.buy_price_currency,
    tva_vente: String(initial.tva_vente ?? 18),
    tva_achat: String(initial.tva_achat ?? 18),
    barcode: initial.barcode ?? "",
  })

  function setF(key: string, val: string | boolean) {
    setForm(f => ({ ...f, [key]: val }))
  }

  function resetForm(p: Product) {
    setForm({
      name: p.name,
      reference: p.reference ?? "",
      merchant_reference: p.merchant_reference ?? "",
      brand: p.brand ?? "",
      sku: p.sku ?? "",
      origin: p.origin ?? "",
      internal_notes: p.internal_notes ?? "",
      description: p.description ?? "",
      category_id: p.category?.id ?? "",
      unit_id: p.unit?.id ?? "",
      product_type: p.product_type ?? "consumable",
      packaging: p.packaging ?? "",
      packaging_other: p.packaging_other ?? "",
      can_be_sold: p.can_be_sold ?? true,
      can_be_purchased: p.can_be_purchased ?? true,
      sell_price: String(p.sell_price ?? ""),
      currency: p.currency,
      buy_price: String(p.buy_price ?? ""),
      buy_price_currency: p.buy_price_currency,
      tva_vente: String(p.tva_vente ?? 18),
      tva_achat: String(p.tva_achat ?? 18),
      barcode: p.barcode ?? "",
    })
  }

  const [saveError, setSaveError] = useState<string | null>(null)

  async function validatePackaging() {
    setSaveError(null)
    const res = await fetch(`/api/stock/produits/${product.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ validate_packaging: true }) })
    const json = await res.json().catch(() => ({}))
    if (!res.ok) { setSaveError(json.error ?? "Validation impossible"); return }
    setProduct(p => ({ ...p, packaging_status: "valide" }))
  }

  async function save() {
    setSaving(true)
    setSaveError(null)
    const updateData: Record<string, unknown> = {
      name: form.name,
      merchant_reference: form.merchant_reference || null,
      brand: form.brand.trim() || null,
      description: form.description || null,
      category_id: form.category_id || null,
      unit_id: form.unit_id || null,
      product_type: form.product_type,
      can_be_sold: form.can_be_sold,
      // A4: packaging sent only when it was changed (an older sheet without packaging stays editable for other fields)
      ...(form.packaging !== (product.packaging ?? "") || form.packaging_other !== (product.packaging_other ?? "")
        ? { packaging: form.packaging || null, packaging_other: form.packaging === "Autre" ? form.packaging_other.trim() || null : null }
        : {}),
      can_be_purchased: form.can_be_purchased,
      sell_price: form.sell_price ? parseFloat(form.sell_price) : null,
      currency: form.currency,
      tva_vente: form.tva_vente ? parseFloat(form.tva_vente) : null,
      tva_achat: form.tva_achat ? parseFloat(form.tva_achat) : null,
      barcode: form.barcode || null,
    }
    // "reference" is a commercial reference (printed on quotes and invoices): sent whenever the user can edit
    if (isAdmin) {
      updateData.reference = form.reference || null
    }
    // Purchase price and internal references: only sent when the user can see them (hidden fields are
    // blanked by the page, sending them back would erase the stored values)
    if (seeBuyPrice) {
      updateData.buy_price = form.buy_price ? parseFloat(form.buy_price) : null
      updateData.buy_price_currency = form.buy_price_currency
    }
    if (isAdmin && seeBuyPrice) {
      updateData.sku = form.sku || null
      updateData.origin = form.origin || null
      updateData.internal_notes = form.internal_notes || null
    }
    const res = await fetch(`/api/stock/produits/${product.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(updateData),
    })
    const json = await res.json()
    if (res.ok && json) {
      setProduct(json as Product)
      setEditing(false)
    } else {
      setSaveError(json.error ?? "Erreur lors de la sauvegarde")
    }
    setSaving(false)
  }

  async function uploadDocument(file: File) {
    setUploading(true)
    try {
      const supabase = createClient()
      const path = `${product.id}/${Date.now()}-${file.name}`
      const { error: storageError } = await supabase.storage
        .from("product-documents")
        .upload(path, file, { upsert: false })
      if (storageError) throw storageError

      const { data: urlData } = supabase.storage.from("product-documents").getPublicUrl(path)
      const docRes = await fetch(`/api/stock/produits/${product.id}/documents`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type: uploadType,
          name: file.name,
          url: urlData.publicUrl,
          file_size: file.size,
        }),
      })
      const doc = await docRes.json()
      if (docRes.ok && doc) {
        setDocuments(prev => [doc as ProductDocument, ...prev])
      }
    } finally {
      setUploading(false)
      if (fileInputRef.current) fileInputRef.current.value = ""
    }
  }

  async function uploadImage(file: File) {
    setUploadingImage(true)
    try {
      const supabase = createClient()
      const ext = file.name.split(".").pop() ?? "jpg"
      const path = `${product.id}/image.${ext}`
      const { error: storageError } = await supabase.storage
        .from("product-documents")
        .upload(path, file, { upsert: true })
      if (storageError) throw storageError
      const { data: urlData } = supabase.storage.from("product-documents").getPublicUrl(path)
      const res = await fetch(`/api/stock/produits/${product.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ image_url: urlData.publicUrl }),
      })
      if (res.ok) {
        setProduct(p => ({ ...p, image_url: urlData.publicUrl }))
      }
    } finally {
      setUploadingImage(false)
      if (imageInputRef.current) imageInputRef.current.value = ""
    }
  }

  const [deleteError, setDeleteError] = useState<string | null>(null)
  // Deactivation / reactivation ("produits.gerer"): a deactivated product cannot be sold anymore
  // but stays in history and in the stock screens
  const canManage = can("produits.gerer")
  const [confirmToggle, setConfirmToggle] = useState(false)
  const [toggling, setToggling] = useState(false)
  const [toggleError, setToggleError] = useState<string | null>(null)
  const [toggleResult, setToggleResult] = useState<string | null>(null)

  async function toggleActive() {
    const next = !product.is_active
    setToggling(true)
    setToggleError(null)
    const res = await fetch(`/api/stock/produits/${product.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ is_active: next }),
    })
    const json = await res.json().catch(() => ({}))
    setToggling(false)
    if (!res.ok) {
      setToggleError(json.error ?? "Erreur lors de la mise à jour")
      return
    }
    setProduct(p => ({ ...p, is_active: next }))
    setConfirmToggle(false)
    setToggleResult(next
      ? "Produit réactivé : il peut de nouveau être vendu."
      : "Produit désactivé : il ne peut plus être vendu, mais reste dans l'historique et les écrans de stock.")
    router.refresh()
  }

  // "Informations à compléter" block: edited with "produits.gerer" (canManage), read only otherwise
  const [miEditing, setMiEditing] = useState(false)
  const [miText, setMiText] = useState("")
  const [miComplete, setMiComplete] = useState(false)
  const [miSaving, setMiSaving] = useState(false)
  const [miError, setMiError] = useState<string | null>(null)
  const missingItems = splitMissing(product.missing_info)

  function startMiEdit() {
    setMiText(missingItems.join("\n"))
    setMiComplete(!product.to_complete)
    setMiError(null)
    setMiEditing(true)
  }

  async function saveMissingInfo(patch: { missing_info?: string | null; to_complete: boolean }) {
    setMiSaving(true)
    setMiError(null)
    const res = await fetch(`/api/stock/produits/${product.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    })
    const json = await res.json().catch(() => ({}))
    setMiSaving(false)
    if (!res.ok) {
      setMiError(json.error ?? "Erreur lors de l'enregistrement")
      return
    }
    // Only the two fields of this block are taken from the answer (the rest of the page keeps its values)
    setProduct(p => ({
      ...p,
      to_complete: typeof json.to_complete === "boolean" ? json.to_complete : patch.to_complete,
      missing_info: "missing_info" in json ? json.missing_info : (patch.missing_info ?? p.missing_info),
    }))
    setMiEditing(false)
    router.refresh()
  }

  async function deleteProduct() {
    setDeleting(true)
    setDeleteError(null)
    const res = await fetch(`/api/stock/produits/${product.id}`, { method: "DELETE" })
    if (res.ok) {
      router.push(`/${locale}/stock/produits`)
    } else {
      const json = await res.json()
      setDeleteError(json.error ?? "Erreur lors de la suppression")
      setDeleting(false)
      setConfirmDelete(false)
    }
  }

  async function deleteDocument(docId: string) {
    const res = await fetch(`/api/stock/produits/${product.id}/documents/${docId}`, { method: "DELETE" })
    if (res.ok) {
      setDocuments(prev => prev.filter(d => d.id !== docId))
    }
  }

  // AR-6: the stock value is the CUMP of the VALUED quantity; stock without a justified cost is shown as "Non valorisé",
  // never as 0 and never estimated from the catalogue buy price
  const stockValueLabel = !valuation ? null
    : valuation.unitCost == null ? "Non valorisé"
    : formatCurrency(valuation.unitCost * valuation.quantityValued, valuation.currency)
      + (valuation.quantityValued < valuation.quantity ? ` (${valuation.quantity - valuation.quantityValued} non valorisé(s))` : "")
  const forecast = totalStock + incoming - outgoing

  const TABS: { key: Tab; label: string; adminOnly?: boolean }[] = [
    { key: "general", label: t("tabGeneral") },
    { key: "interne", label: t("tabRefInterne"), adminOnly: true },
    { key: "prix", label: t("tabPrix") },
    { key: "inventaire", label: t("tabInventaire") },
    { key: "documents", label: documents.length > 0 ? `${t("tabDocuments")} (${documents.length})` : t("tabDocuments") },
    { key: "mouvements", label: t("tabMouvements") },
  ]

  // Internal references tab: "produits.prix_achat" (read-only unless the user can also edit the product)
  // Inventory and movements tabs: GEG Guinée only (no stock in use in GEG Singapour)
  const visibleTabs = TABS
    .filter(t => !t.adminOnly || seeBuyPrice)
    .filter(t => stockEnabled || (t.key !== "inventaire" && t.key !== "mouvements"))
  // Document upload / deletion routes only write to GEG Guinée: read-only elsewhere
  const canEditDocs = isAdmin && stockEnabled

  const inputCls = "w-full px-3 py-2 text-sm border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"

  return (
    <div className="min-h-screen bg-gray-50">
      {/* Top bar */}
      <div className="bg-white border-b border-gray-200 px-4 md:px-6 py-3 flex items-center gap-3 md:gap-4">
        <Link href={`/${locale}/stock/produits`} className="text-gray-400 hover:text-gray-600 transition">
          <ArrowLeft className="w-5 h-5" />
        </Link>
        <div className="flex items-center gap-2 text-sm text-gray-500 min-w-0">
          <span className="hidden sm:inline" title={`Catalogue — ${companyName}`}>{t("breadcrumbProduits")} <span className="text-gray-400">({companyName})</span></span>
          <ChevronRight className="w-3 h-3 hidden sm:inline" />
          <span className="text-gray-800 font-medium truncate">{product.name}</span>
        </div>
        <div className="ml-auto flex items-center gap-2">
          {editing ? (
            <>
              <Button variant="secondary" onClick={() => { setEditing(false); resetForm(product) }}>
                <X className="w-4 h-4" /> <span className="hidden sm:inline">{t("btnAnnuler")}</span>
              </Button>
              <Button onClick={save} disabled={saving}>
                <Save className="w-4 h-4" /> {saving ? "…" : <span className="hidden sm:inline">{t("btnEnregistrer")}</span>}
              </Button>
            </>
          ) : (isAdmin || canDelete || canManage) && (
            <>
              {canManage && (
              <Button variant="secondary" onClick={() => { setToggleError(null); setConfirmToggle(true) }}
                className={product.is_active ? "text-amber-700 border-amber-200 hover:bg-amber-50" : "text-emerald-700 border-emerald-200 hover:bg-emerald-50"}>
                {product.is_active ? "Désactiver" : "Réactiver"}
              </Button>
              )}
              {canDelete && (
              <button onClick={() => setConfirmDelete(true)}
                className="p-2 rounded-lg text-gray-400 hover:text-red-500 hover:bg-red-50 transition">
                <Trash2 className="w-4 h-4" />
              </button>
              )}
              {isAdmin && (
              <Button variant="secondary" onClick={() => setEditing(true)}>
                <Edit2 className="w-4 h-4" /> <span className="hidden sm:inline">{t("btnModifier")}</span>
              </Button>
              )}
            </>
          )}
        </div>
      </div>

      <div className="max-w-5xl mx-auto px-4 md:px-6 py-4 md:py-6">
        {toggleResult && (
          <div className={`flex items-start justify-between gap-3 mb-4 rounded-lg px-4 py-2.5 text-sm border ${product.is_active ? "bg-emerald-50 border-emerald-200 text-emerald-800" : "bg-amber-50 border-amber-200 text-amber-800"}`}>
            <span>{toggleResult}</span>
            <button onClick={() => setToggleResult(null)} className="opacity-60 hover:opacity-100"><X className="w-4 h-4" /></button>
          </div>
        )}
        {!product.is_active && !toggleResult && (
          <div className="mb-4 rounded-lg px-4 py-2.5 text-sm border bg-gray-100 border-gray-200 text-gray-700">
            Ce produit est désactivé : il ne peut plus être vendu, mais reste dans l&apos;historique et les écrans de stock.
          </div>
        )}
        {/* Informations à compléter */}
        {(product.to_complete || missingItems.length > 0 || miEditing) ? (
          <div className={`mb-4 rounded-xl border px-4 md:px-5 py-4 ${product.to_complete ? "bg-orange-50 border-orange-200" : "bg-white border-gray-100 shadow-sm"}`}>
            <div className="flex items-start justify-between gap-3 flex-wrap">
              <div className="flex items-center gap-2 flex-wrap">
                <AlertTriangle className={`w-4 h-4 ${product.to_complete ? "text-orange-600" : "text-gray-400"}`} />
                <h2 className="text-sm font-semibold text-gray-900">Informations à compléter</h2>
                {product.to_complete
                  ? <span className="text-[11px] font-semibold px-2 py-0.5 rounded-md bg-orange-100 text-orange-700 border border-orange-200">À compléter</span>
                  : <span className="text-[11px] font-semibold px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-700">Fiche complète</span>}
              </div>
              {canManage && !miEditing && (
                <div className="flex gap-2 flex-wrap">
                  <button onClick={startMiEdit}
                    className="flex items-center gap-1 px-3 py-1.5 text-xs font-medium rounded-lg border border-gray-200 bg-white text-gray-700 hover:bg-gray-50 transition">
                    <Edit2 className="w-3.5 h-3.5" /> Modifier
                  </button>
                  {product.to_complete && (
                    <button onClick={() => saveMissingInfo({ to_complete: false })} disabled={miSaving}
                      className="px-3 py-1.5 text-xs font-medium rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50 transition">
                      {miSaving ? "…" : "Marquer la fiche complète"}
                    </button>
                  )}
                </div>
              )}
            </div>

            {miEditing && canManage ? (
              <div className="mt-3 space-y-3">
                <div>
                  <label className="block text-xs text-gray-600 mb-1">Ce qu&apos;il manque sur la fiche (une information par ligne)</label>
                  <textarea value={miText} onChange={e => setMiText(e.target.value)} rows={4}
                    className={`${inputCls} bg-white resize-y`} placeholder={"ex : prix de vente\nconditionnement\nfiche technique"} />
                </div>
                <label className="flex items-center gap-2 text-sm text-gray-800 cursor-pointer select-none">
                  <input type="checkbox" checked={miComplete} onChange={e => setMiComplete(e.target.checked)} className="w-4 h-4 rounded accent-emerald-600" />
                  Fiche complète (plus rien à compléter)
                </label>
                <div className="flex justify-end gap-2">
                  <Button variant="secondary" onClick={() => { setMiEditing(false); setMiError(null) }} disabled={miSaving}>Annuler</Button>
                  <Button onClick={() => saveMissingInfo({ missing_info: splitMissing(miText).join(" ; ") || null, to_complete: !miComplete })} disabled={miSaving}>
                    <Save className="w-4 h-4" /> {miSaving ? "…" : "Enregistrer"}
                  </Button>
                </div>
              </div>
            ) : missingItems.length > 0 ? (
              <ul className="mt-2 list-disc pl-6 space-y-0.5 text-sm text-gray-700">
                {missingItems.map((m, i) => <li key={i}>{m}</li>)}
              </ul>
            ) : (
              <p className="mt-2 text-sm text-gray-500 italic">Aucune information manquante indiquée.</p>
            )}
            {product.to_complete && !miEditing && (
              <p className="mt-2 text-xs text-gray-500">
                Cette fiche peut déjà être utilisée dans les devis et factures.{" "}
                {canManage ? "Complétez-la dès que possible, puis marquez-la complète." : "Un utilisateur autorisé à gérer les produits la complétera."}
              </p>
            )}
            {miError && <p className="mt-2 text-xs text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{miError}</p>}
          </div>
        ) : canManage && (
          <div className="mb-2 flex justify-end">
            <button onClick={startMiEdit} className="text-xs text-gray-500 hover:text-orange-700 hover:underline">
              Signaler des informations manquantes
            </button>
          </div>
        )}

        {/* Product header */}
        <div className="bg-white rounded-xl border border-gray-100 shadow-sm mb-4">
          <div className="px-4 md:px-6 pt-5 pb-4 border-b border-gray-100">
            <div className="flex items-start gap-3 md:gap-4">
              <div className="relative group flex-shrink-0">
                <div className="w-16 h-16 md:w-20 md:h-20 rounded-xl bg-blue-50 flex items-center justify-center overflow-hidden border border-gray-100">
                  {product.image_url
                    ? <img src={product.image_url} alt={product.name} className="w-full h-full object-cover" />
                    : <Package className="w-6 h-6 md:w-8 md:h-8 text-blue-400" />
                  }
                </div>
                {isAdmin && (
                <button
                  onClick={() => imageInputRef.current?.click()}
                  disabled={uploadingImage}
                  className="absolute inset-0 rounded-xl bg-black/40 opacity-0 group-hover:opacity-100 transition flex items-center justify-center"
                >
                  <Upload className="w-5 h-5 text-white" />
                </button>
                )}
                <input ref={imageInputRef} type="file" accept="image/*" className="hidden"
                  onChange={e => { if (e.target.files?.[0]) uploadImage(e.target.files[0]) }}
                />
              </div>
              <div className="flex-1 min-w-0">
                {editing ? (
                  <input
                    value={form.name}
                    onChange={e => setF("name", e.target.value)}
                    className="text-xl md:text-2xl font-bold text-gray-900 w-full border-b-2 border-blue-500 outline-none bg-transparent pb-1"
                  />
                ) : (
                  <div className="flex flex-wrap items-center gap-2">
                    <h1 className="text-xl md:text-2xl font-bold text-gray-900">{product.name}</h1>
                    {!product.is_active && (
                      <span className="text-xs font-semibold px-2 py-0.5 rounded-md bg-gray-200 text-gray-700" title="Non vendable ; reste dans l'historique et les écrans de stock">
                        Désactivé
                      </span>
                    )}
                    {product.to_complete && (
                      <span className="text-xs font-semibold px-2 py-0.5 rounded-md bg-orange-100 text-orange-700 border border-orange-200" title="Des informations manquent sur cette fiche">
                        À compléter
                      </span>
                    )}
                    {stockEnabled && totalStock < 0 && (
                      <span className="text-xs font-semibold px-2 py-0.5 rounded-md bg-red-100 text-red-700">Stock négatif</span>
                    )}
                  </div>
                )}
                {/* References row */}
                <div className="flex flex-wrap items-center gap-3 mt-1.5">
                  {product.product_code && (
                    <span className="text-xs text-blue-800 font-mono font-bold bg-blue-100 px-2 py-0.5 rounded border border-blue-200">
                      {product.product_code}
                    </span>
                  )}
                  {(editing ? form.brand : product.brand) && (
                    <span className="text-xs text-gray-700 bg-gray-100 px-2 py-0.5 rounded">
                      Marque : <span className="font-semibold">{editing ? form.brand : product.brand}</span>
                    </span>
                  )}
                  {/* Commercial reference (printed on quotes and invoices): visible to everyone */}
                  {(editing ? form.reference : product.reference) && (
                    <span className="text-xs text-gray-700 font-mono bg-gray-100 px-2 py-0.5 rounded">
                      Réf. {editing ? form.reference : product.reference}
                    </span>
                  )}
                  {(editing ? form.merchant_reference : product.merchant_reference) && (
                    <span className="text-xs text-gray-500 font-mono bg-gray-100 px-2 py-0.5 rounded">
                      <Eye className="w-3 h-3 inline mr-1 text-gray-400" />
                      {editing ? form.merchant_reference : product.merchant_reference}
                    </span>
                  )}
                  {seeBuyPrice && (editing ? form.sku : product.sku) && (
                    <span className="text-xs text-blue-700 font-mono bg-blue-50 px-2 py-0.5 rounded">
                      SKU: {editing ? form.sku : product.sku}
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-4 md:gap-6 mt-3">
                  {[
                    { key: "can_be_sold", label: t("canBeSold"), icon: ShoppingCart },
                    { key: "can_be_purchased", label: t("canBePurchased"), icon: ShoppingBag },
                  ].map(({ key, label, icon: Icon }) => (
                    <label key={key} className="flex items-center gap-2 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={(editing ? form : product)[key as keyof typeof form] as boolean ?? true}
                        onChange={e => editing && setF(key, e.target.checked)}
                        disabled={!editing}
                        className="w-4 h-4 rounded accent-blue-600"
                      />
                      <Icon className="w-3.5 h-3.5 text-gray-400" />
                      <span className="text-xs md:text-sm text-gray-600">{label}</span>
                    </label>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* Smart buttons (stock figures): GEG Guinée only */}
          {stockEnabled && (
          <div className="flex divide-x divide-gray-100 overflow-x-auto">
            {[
              { label: t("statEnStock"), value: formatNumber(totalStock), color: totalStock < 0 ? "text-red-600" : totalStock === 0 ? "text-gray-400" : "text-blue-600", onClick: () => setTab("mouvements") },
              { label: t("statEntrees"), value: formatNumber(incoming), color: "text-emerald-600", onClick: () => setTab("mouvements") },
              { label: t("statSorties"), value: formatNumber(outgoing), color: "text-red-500", onClick: () => setTab("mouvements") },
              { label: t("statPrevu"), value: formatNumber(forecast), color: forecast < 0 ? "text-red-600" : "text-purple-600", onClick: () => setTab("inventaire") },
              ...(seeStockValue && stockValueLabel ? [{ label: t("statValeurStock"), value: stockValueLabel, color: valuation?.unitCost == null || (valuation && valuation.quantityValued < valuation.quantity) ? "text-amber-700" : "text-gray-700", onClick: undefined }] : []),
            ].map(({ label, value, color, onClick }) => (
              <div key={label}
                className={`flex-1 min-w-[80px] px-3 md:px-6 py-3 text-center ${onClick ? "hover:bg-gray-50 cursor-pointer" : ""} transition`}
                onClick={onClick}
              >
                <div className={`text-base md:text-xl font-bold ${color}`}>{value}</div>
                <div className="text-xs text-gray-400 mt-0.5">{label}</div>
              </div>
            ))}
          </div>
          )}
        </div>

        {/* Tabs */}
        <div className="bg-white rounded-xl border border-gray-100 shadow-sm">
          <div className="flex border-b border-gray-100 overflow-x-auto">
            {visibleTabs.map(t => (
              <button
                key={t.key}
                onClick={() => setTab(t.key)}
                className={`px-4 md:px-5 py-3 text-xs md:text-sm font-medium transition border-b-2 -mb-px whitespace-nowrap flex items-center gap-1.5 ${
                  tab === t.key
                    ? "border-blue-600 text-blue-600"
                    : "border-transparent text-gray-500 hover:text-gray-700"
                }`}
              >
                {t.adminOnly && <Lock className="w-3 h-3" />}
                {t.label}
              </button>
            ))}
          </div>

          <div className="p-4 md:p-6">

            {/* GÉNÉRAL */}
            {tab === "general" && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-10 gap-y-5">
                <div>
                  <label className="block text-xs font-semibold text-gray-500 uppercase tracking-wide mb-1.5">{t("labelTypeProduit")}</label>
                  {editing ? (
                    <div className="flex gap-3 flex-wrap">
                      {PRODUCT_TYPES.map(pt => (
                        <label key={pt.value} className="flex items-center gap-1.5 cursor-pointer">
                          <input type="radio" name="product_type" value={pt.value}
                            checked={form.product_type === pt.value}
                            onChange={() => setF("product_type", pt.value)}
                            className="accent-blue-600" />
                          <span className="text-sm text-gray-700">{pt.label}</span>
                        </label>
                      ))}
                    </div>
                  ) : (
                    <p className="text-sm text-gray-800">{PRODUCT_TYPES.find(pt => pt.value === product.product_type)?.label ?? t("typeConsommable")}</p>
                  )}
                </div>

                <div>
                  <label className="block text-xs font-semibold text-gray-500 uppercase tracking-wide mb-1.5">{t("labelCategorie")}</label>
                  {editing ? (
                    <select value={form.category_id} onChange={e => setF("category_id", e.target.value)} className={inputCls}>
                      <option value="">{t("optionAucune")}</option>
                      {categories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                    </select>
                  ) : (
                    <p className="text-sm text-gray-800">{product.category?.name ?? "—"}</p>
                  )}
                </div>

                <div>
                  <label className="block text-xs font-semibold text-gray-500 uppercase tracking-wide mb-1.5">{t("labelUniteMesure")}</label>
                  {editing ? (
                    <select value={form.unit_id} onChange={e => setF("unit_id", e.target.value)} className={inputCls}>
                      <option value="">{t("optionAucune")}</option>
                      {units.map(u => <option key={u.id} value={u.id}>{u.name}</option>)}
                    </select>
                  ) : (
                    <p className="text-sm text-gray-800">{product.unit?.name ?? "—"}</p>
                  )}
                </div>

                <div>
                  <label className="block text-xs font-semibold text-gray-500 uppercase tracking-wide mb-1.5">
                    Marque
                    <span className="ml-1.5 text-xs text-gray-400 normal-case font-normal">(une autre marque = un autre article)</span>
                  </label>
                  {editing ? (
                    <input value={form.brand} onChange={e => setF("brand", e.target.value)}
                      className={inputCls} placeholder="ex: Total, Shell…" />
                  ) : (
                    <p className="text-sm text-gray-800">{product.brand ?? "—"}</p>
                  )}
                </div>

                {/* A4 / M5: packaging (closed list) — 20 L and 200 L are two distinct sheets, no conversion */}
                {["storable", "consumable"].includes((editing ? form.product_type : product.product_type) ?? "consumable") && (
                <div>
                  <label className="block text-xs font-semibold text-gray-500 uppercase tracking-wide mb-1.5">
                    Conditionnement
                    <span className="ml-1.5 text-xs text-gray-400 normal-case font-normal">(un autre conditionnement = une autre fiche)</span>
                  </label>
                  {editing ? (
                    <div className="flex gap-2">
                      <select value={form.packaging} onChange={e => setF("packaging", e.target.value)} className={inputCls} data-testid="packaging-select">
                        <option value="">— à renseigner —</option>
                        {PACKAGING_OPTIONS.map(p => <option key={p} value={p}>{p}</option>)}
                      </select>
                      {form.packaging === "Autre" && (
                        <input value={form.packaging_other} onChange={e => setF("packaging_other", e.target.value)} className={inputCls} placeholder="Précisez (obligatoire)" />
                      )}
                    </div>
                  ) : (
                    <div className="flex items-center gap-2 flex-wrap">
                      <p className="text-sm text-gray-800">{product.packaging === "Autre" ? `Autre : ${product.packaging_other ?? ""}` : product.packaging ?? "— à renseigner —"}</p>
                      {product.packaging_status === "a_valider" && (
                        <span className="text-[11px] px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 font-medium">À valider par un Manager : fiche inutilisable sur les documents</span>
                      )}
                      {product.packaging_status === "a_valider" && canValidatePackaging && (
                        <button type="button" onClick={validatePackaging} className="text-xs text-blue-600 hover:underline font-medium" data-testid="validate-packaging">Valider ce conditionnement</button>
                      )}
                    </div>
                  )}
                </div>
                )}

                {/* E5: commercial reference, visible to everyone, editable with "produits.gerer" */}
                <div>
                  <label className="block text-xs font-semibold text-gray-500 uppercase tracking-wide mb-1.5">
                    Référence
                    <span className="ml-1.5 text-xs text-gray-400 normal-case font-normal">(imprimée sur devis et factures)</span>
                  </label>
                  {editing && isAdmin ? (
                    <input value={form.reference} onChange={e => setF("reference", e.target.value)}
                      className={inputCls} placeholder="INT-001" />
                  ) : (
                    <p className="text-sm font-mono text-gray-800">{product.reference ?? "—"}</p>
                  )}
                </div>

                <div>
                  <label className="block text-xs font-semibold text-gray-500 uppercase tracking-wide mb-1.5">
                    {t("labelRefMarchande")}
                    <span className="ml-1.5 text-xs text-gray-400 normal-case font-normal">{t("visibleClients")}</span>
                  </label>
                  {editing ? (
                    <input value={form.merchant_reference} onChange={e => setF("merchant_reference", e.target.value)}
                      className={inputCls} placeholder="ex: DPL-15W40-208L" />
                  ) : (
                    <p className="text-sm font-mono text-gray-800">{product.merchant_reference ?? "—"}</p>
                  )}
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-gray-500 uppercase tracking-wide mb-1.5">{t("labelDescription")}</label>
                  {editing ? (
                    <textarea value={form.description} onChange={e => setF("description", e.target.value)}
                      rows={3} className={`${inputCls} resize-none`} placeholder={t("placeholderDescription")} />
                  ) : (
                    <p className="text-sm text-gray-600">{product.description ?? <span className="text-gray-300 italic">{t("aucuneDescription")}</span>}</p>
                  )}
                </div>

                {/* No inventory tab outside GEG Guinée: the barcode is shown here */}
                {!stockEnabled && (
                  <div>
                    <label className="block text-xs font-semibold text-gray-500 uppercase tracking-wide mb-1.5">{t("labelCodeBarres")}</label>
                    {editing ? (
                      <input value={form.barcode} onChange={e => setF("barcode", e.target.value)}
                        className={inputCls} placeholder="5901234123457" />
                    ) : (
                      <p className="text-sm font-mono text-gray-800">{product.barcode ?? "—"}</p>
                    )}
                  </div>
                )}

                {stockEnabled && stockLevels.length > 0 && (
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-semibold text-gray-500 uppercase tracking-wide mb-2">{t("labelStockParEntrepot")}</label>
                    <div className="flex gap-3 flex-wrap">
                      {stockLevels.map((sl, i) => (
                        <div key={i} className={`flex items-center gap-2 rounded-lg px-4 py-2 border ${Number(sl.quantity) < 0 ? "bg-red-50 border-red-200" : "bg-gray-50 border-gray-200"}`}>
                          <Warehouse className="w-4 h-4 text-gray-400" />
                          <span className="text-sm text-gray-600">{(sl.warehouse as { name: string } | null)?.name ?? "—"}</span>
                          <span className={`text-sm font-bold ml-2 ${Number(sl.quantity) < 0 ? "text-red-600" : "text-blue-600"}`}>
                            {formatNumber(Number(sl.quantity))}
                          </span>
                          {Number(sl.quantity) < 0 && (
                            <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-red-100 text-red-700">Stock négatif</span>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* RÉFÉRENCE INTERNE — admin only */}
            {tab === "interne" && seeBuyPrice && (
              <div className="space-y-6">
                <div className="flex items-center gap-2 text-sm text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-4 py-2.5">
                  <Lock className="w-4 h-4 flex-shrink-0" />
                  {t("adminOnlyNotice")}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-10 gap-y-5">
                  <div>
                    <label className="block text-xs font-semibold text-gray-500 uppercase tracking-wide mb-1.5">{t("labelSku")}</label>
                    {editing ? (
                      <input value={form.sku} onChange={e => setF("sku", e.target.value)}
                        className={inputCls} placeholder="ex: OIL-15W40-208-FUT" />
                    ) : (
                      <p className="text-sm font-mono text-gray-800">{product.sku ?? "—"}</p>
                    )}
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-gray-500 uppercase tracking-wide mb-1.5">{t("labelPaysOrigine")}</label>
                    {editing ? (
                      <input value={form.origin} onChange={e => setF("origin", e.target.value)}
                        className={inputCls} placeholder={t("placeholderOrigine")} />
                    ) : (
                      <p className="text-sm text-gray-800">{product.origin ?? "—"}</p>
                    )}
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-gray-500 uppercase tracking-wide mb-1.5">{t("labelNotesInternes")}</label>
                  {editing ? (
                    <textarea value={form.internal_notes} onChange={e => setF("internal_notes", e.target.value)}
                      rows={4} className={`${inputCls} resize-none`}
                      placeholder={t("placeholderNotesInternes")} />
                  ) : (
                    <p className="text-sm text-gray-600 whitespace-pre-wrap">{product.internal_notes ?? <span className="text-gray-300 italic">{t("aucuneNote")}</span>}</p>
                  )}
                </div>
              </div>
            )}

            {/* PRIX */}
            {tab === "prix" && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-10 gap-y-5">
                <div>
                  <label className="block text-xs font-semibold text-gray-500 uppercase tracking-wide mb-1.5">{t("labelPrixVente")}</label>
                  {editing ? (
                    <div className="flex gap-2">
                      <input type="number" value={form.sell_price} onChange={e => setF("sell_price", e.target.value)}
                        className="flex-1 px-3 py-2 text-sm border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                        placeholder="0" />
                      <select value={form.currency} onChange={e => setF("currency", e.target.value)}
                        className="px-3 py-2 text-sm border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500">
                        {["GNF", "USD", "EUR"].map(c => <option key={c}>{c}</option>)}
                      </select>
                    </div>
                  ) : (
                    <p className="text-sm font-semibold text-gray-900">{product.sell_price ? formatCurrency(product.sell_price, product.currency) : "—"}</p>
                  )}
                </div>

                <div>
                  <label className="block text-xs font-semibold text-gray-500 uppercase tracking-wide mb-1.5">{t("labelTvaVente")}</label>
                  {editing ? (
                    <input type="number" value={form.tva_vente} onChange={e => setF("tva_vente", e.target.value)}
                      className={inputCls} placeholder="18" />
                  ) : (
                    <p className="text-sm text-gray-800">{product.tva_vente ?? 18}%</p>
                  )}
                </div>

                {seeBuyPrice && (
                <div>
                  <label className="block text-xs font-semibold text-gray-500 uppercase tracking-wide mb-1.5">{t("labelCoutAchat")}</label>
                  {editing ? (
                    <div className="flex gap-2">
                      <input type="number" value={form.buy_price} onChange={e => setF("buy_price", e.target.value)}
                        className="flex-1 px-3 py-2 text-sm border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                        placeholder="0" />
                      <select value={form.buy_price_currency} onChange={e => setF("buy_price_currency", e.target.value)}
                        className="px-3 py-2 text-sm border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500">
                        {["GNF", "USD", "EUR"].map(c => <option key={c}>{c}</option>)}
                      </select>
                    </div>
                  ) : (
                    <p className="text-sm font-semibold text-gray-900">{product.buy_price ? formatCurrency(product.buy_price, product.buy_price_currency) : "—"}</p>
                  )}
                </div>
                )}

                <div>
                  <label className="block text-xs font-semibold text-gray-500 uppercase tracking-wide mb-1.5">{t("labelTvaAchat")}</label>
                  {editing ? (
                    <input type="number" value={form.tva_achat} onChange={e => setF("tva_achat", e.target.value)}
                      className={inputCls} placeholder="18" />
                  ) : (
                    <p className="text-sm text-gray-800">{product.tva_achat ?? 18}%</p>
                  )}
                </div>

                {seeBuyPrice && product.sell_price && product.buy_price && (
                  <div className="sm:col-span-2 bg-blue-50 rounded-xl p-4 flex flex-wrap gap-8">
                    <div>
                      <p className="text-xs text-blue-600 font-semibold uppercase tracking-wide mb-1">{t("margeBrute")}</p>
                      <p className="text-lg font-bold text-blue-700">{formatCurrency(product.sell_price - product.buy_price, product.currency)}</p>
                    </div>
                    <div>
                      <p className="text-xs text-blue-600 font-semibold uppercase tracking-wide mb-1">{t("tauxMarge")}</p>
                      <p className="text-lg font-bold text-blue-700">{((product.sell_price - product.buy_price) / product.buy_price * 100).toFixed(1)}%</p>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* INVENTAIRE */}
            {tab === "inventaire" && stockEnabled && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-10 gap-y-5">
                <div>
                  <label className="block text-xs font-semibold text-gray-500 uppercase tracking-wide mb-1.5">{t("labelCodeBarres")}</label>
                  {editing ? (
                    <input value={form.barcode} onChange={e => setF("barcode", e.target.value)}
                      className={inputCls} placeholder="5901234123457" />
                  ) : (
                    <p className="text-sm font-mono text-gray-800">{product.barcode ?? "—"}</p>
                  )}
                </div>

                <div>
                  <label className="block text-xs font-semibold text-gray-500 uppercase tracking-wide mb-1.5">{t("labelQuantiteDisponible")}</label>
                  <p className={`text-2xl font-bold ${totalStock < 0 ? "text-red-600" : totalStock === 0 ? "text-gray-400" : "text-blue-600"}`}>
                    {formatNumber(totalStock)} <span className="text-sm font-normal text-gray-500">{initial.unit?.name ?? t("defaultUnit")}</span>
                    {totalStock < 0 && (
                      <span className="ml-2 align-middle text-xs font-semibold px-2 py-0.5 rounded-md bg-red-100 text-red-700">Stock négatif</span>
                    )}
                  </p>
                </div>

                {/* Stock per warehouse: negative quantities (delivery with derogation) are shown as recorded */}
                {stockLevels.length > 0 && (
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-semibold text-gray-500 uppercase tracking-wide mb-2">{t("labelStockParEntrepot")}</label>
                    <div className="border border-gray-200 rounded-lg overflow-hidden">
                      <table className="w-full text-sm">
                        <tbody className="divide-y divide-gray-100">
                          {stockLevels.map((sl, i) => {
                            const q = Number(sl.quantity)
                            return (
                              <tr key={i} className={q < 0 ? "bg-red-50/60" : ""}>
                                <td className="px-4 py-2 text-gray-700">{sl.warehouse?.name ?? "—"}</td>
                                <td className={`px-4 py-2 text-right font-bold tabular-nums ${q < 0 ? "text-red-600" : q === 0 ? "text-gray-400" : "text-blue-600"}`}>
                                  {formatNumber(q)}
                                  {q < 0 && <span className="ml-2 text-[10px] font-semibold px-1.5 py-0.5 rounded bg-red-100 text-red-700">Stock négatif</span>}
                                </td>
                              </tr>
                            )
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}

                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-gray-500 uppercase tracking-wide mb-3">{t("labelPrevisionStock")}</label>
                  <div className="bg-gray-50 rounded-xl border border-gray-200 p-4">
                    <div className="flex items-center gap-2 mb-3">
                      <Warehouse className="w-4 h-4 text-gray-400" />
                      <span className="text-sm font-medium text-gray-600">{warehouses[0]?.name ?? t("entrepotPrincipal")}</span>
                    </div>
                    <div className="flex items-center gap-2 md:gap-4 text-center overflow-x-auto">
                      {[
                        { label: t("prevDisponible"), value: formatNumber(totalStock), color: totalStock < 0 ? "text-red-600" : "text-blue-600" },
                        { label: "+", value: null, color: "text-gray-300" },
                        { label: t("prevEntrant"), value: formatNumber(incoming), color: "text-emerald-600" },
                        { label: "−", value: null, color: "text-gray-300" },
                        { label: t("prevSortant"), value: formatNumber(outgoing), color: "text-red-500" },
                        { label: "=", value: null, color: "text-gray-300" },
                        { label: t("prevPrevu"), value: formatNumber(forecast), color: forecast < 0 ? "text-red-600" : "text-purple-600" },
                      ].map(({ label, value, color }, i) => value !== null ? (
                        <div key={i} className="flex-1 min-w-[60px]">
                          <p className={`text-xl font-bold ${color}`}>{value}</p>
                          <p className="text-xs text-gray-500 mt-1">{label}</p>
                        </div>
                      ) : (
                        <div key={i} className={`text-xl font-light ${color}`}>{label}</div>
                      ))}
                    </div>
                    {forecast < 0 && (
                      <div className="mt-3 bg-red-50 border border-red-200 rounded-lg px-3 py-2 text-xs text-red-600 font-medium">
                        {t("alerteStockInsuffisant")}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* DOCUMENTS */}
            {tab === "documents" && (
              <div className="space-y-6">
                {/* Upload zone */}
                {canEditDocs && (
                  <div className="border-2 border-dashed border-gray-200 rounded-xl p-6 text-center">
                    <Upload className="w-8 h-8 text-gray-300 mx-auto mb-3" />
                    <p className="text-sm font-medium text-gray-600 mb-3">{t("ajouterDocument")}</p>
                    <div className="flex justify-center gap-2 mb-4 flex-wrap">
                      {DOC_TYPES.map(dt => (
                        <button key={dt.value}
                          onClick={() => setUploadType(dt.value as typeof uploadType)}
                          className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition ${
                            uploadType === dt.value
                              ? "bg-blue-600 text-white border-blue-600"
                              : "bg-white text-gray-600 border-gray-200 hover:border-blue-300"
                          }`}>
                          {dt.label}
                        </button>
                      ))}
                    </div>
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept=".pdf,.doc,.docx,.xls,.xlsx,.png,.jpg"
                      className="hidden"
                      onChange={e => { if (e.target.files?.[0]) uploadDocument(e.target.files[0]) }}
                    />
                    <Button variant="secondary" onClick={() => fileInputRef.current?.click()} disabled={uploading}>
                      <Upload className="w-4 h-4" />
                      {uploading ? t("envoiEnCours") : t("choisirFichier")}
                    </Button>
                    <p className="text-xs text-gray-400 mt-2">{t("uploadHint")}</p>
                  </div>
                )}

                {/* Documents by type */}
                {DOC_TYPES.map(dt => {
                  const docs = documents.filter(d => d.type === dt.value)
                  if (docs.length === 0 && !canEditDocs) return null
                  return (
                    <div key={dt.value}>
                      <div className="flex items-center gap-2 mb-3">
                        <div className={`w-7 h-7 rounded-lg ${dt.bg} flex items-center justify-center`}>
                          <dt.icon className={`w-4 h-4 ${dt.color}`} />
                        </div>
                        <h3 className="text-sm font-semibold text-gray-700">{dt.label}</h3>
                        <span className="text-xs text-gray-400">({docs.length})</span>
                      </div>
                      {docs.length === 0 ? (
                        <p className="text-sm text-gray-400 italic pl-9">{t("aucunDocument")}</p>
                      ) : (
                        <div className="space-y-2 pl-9">
                          {docs.map(doc => (
                            <div key={doc.id} className="flex items-center gap-3 bg-gray-50 rounded-lg px-4 py-3 group">
                              <FileText className="w-4 h-4 text-gray-400 flex-shrink-0" />
                              <div className="flex-1 min-w-0">
                                <p className="text-sm font-medium text-gray-800 truncate">{doc.name}</p>
                                <p className="text-xs text-gray-400">
                                  {formatFileSize(doc.file_size)} · {formatDate(doc.created_at, locale)}
                                </p>
                              </div>
                              <a href={doc.url} target="_blank" rel="noopener noreferrer"
                                className="text-gray-400 hover:text-blue-600 transition p-1">
                                <Download className="w-4 h-4" />
                              </a>
                              {canEditDocs && (
                                <button onClick={() => deleteDocument(doc.id)}
                                  className="text-gray-300 hover:text-red-500 transition p-1 opacity-0 group-hover:opacity-100">
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )
                })}

                {documents.length === 0 && !canEditDocs && (
                  <div className="text-center py-12 text-gray-400">
                    <FileText className="w-8 h-8 mx-auto mb-2 opacity-30" />
                    <p>{t("aucunDocumentDisponible")}</p>
                  </div>
                )}
              </div>
            )}

            {/* MOUVEMENTS */}
            {tab === "mouvements" && stockEnabled && (
              <div>
                <div className="flex items-center justify-between mb-4">
                  <p className="text-sm text-gray-500">{moves.length} {t("mouvementCount", { count: moves.length })}</p>
                  <Link
                    href={`/${locale}/stock/mouvements/nouveau?type=adjustment&product=${product.id}`}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-amber-50 text-amber-700 border border-amber-200 hover:bg-amber-100 transition"
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5" />
                    Ajuster le stock
                  </Link>
                </div>
                {moves.length === 0 ? (
                  <div className="text-center py-12 text-gray-400">
                    <BarChart3 className="w-8 h-8 mx-auto mb-2 opacity-30" />
                    <p>{t("aucunMouvement")}</p>
                  </div>
                ) : (
                  <div className="space-y-1">
                    {moves.map(m => (
                      <div key={m.id} className="flex items-center gap-3 md:gap-4 px-3 md:px-4 py-3 rounded-lg hover:bg-gray-50 border border-transparent hover:border-gray-100 transition">
                        <div className={`w-8 h-8 rounded-full flex items-center justify-center flex-shrink-0 ${
                          m.type === "in" ? "bg-emerald-100" : m.type === "out" ? "bg-red-100" : "bg-blue-100"
                        }`}>
                          {m.type === "in" ? <TrendingUp className="w-4 h-4 text-emerald-600" />
                            : m.type === "out" ? <TrendingDown className="w-4 h-4 text-red-500" />
                            : <BarChart3 className="w-4 h-4 text-blue-500" />}
                        </div>
                        <div className="flex-1 min-w-0">
                          <p className="text-sm font-medium text-gray-800">
                            {m.type === "in" ? t("moveEntree") : m.type === "out" ? t("moveSortie") : t("moveTransfert")}
                            {m.reference && <span className="ml-2 text-xs text-gray-400 font-mono">{m.reference}</span>}
                          </p>
                          <p className="text-xs text-gray-400">{formatDate(m.date, locale)}</p>
                        </div>
                        <div className={`text-sm font-bold ${m.type === "in" ? "text-emerald-600" : m.type === "out" ? "text-red-500" : "text-blue-600"}`}>
                          {m.type === "in" ? "+" : m.type === "out" ? "−" : "↔"}{formatNumber(Number(m.quantity))}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Confirm delete modal */}
      {confirmDelete && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-sm p-6">
            <div className="flex items-center gap-3 mb-4">
              <div className="w-10 h-10 rounded-full bg-red-100 flex items-center justify-center flex-shrink-0">
                <AlertTriangle className="w-5 h-5 text-red-600" />
              </div>
              <div>
                <h3 className="font-semibold text-gray-900">{t("confirmDeleteTitle")}</h3>
                <p className="text-sm text-gray-500 mt-0.5">{t("confirmDeleteIrreversible")}</p>
              </div>
            </div>
            <p className="text-sm text-gray-600 bg-gray-50 rounded-lg px-4 py-3 mb-5">
              <span className="font-semibold">{product.name}</span> {t("confirmDeleteBody")}
            </p>
            {deleteError && (
              <p className="text-xs text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2 mb-3">{deleteError}</p>
            )}
            <div className="flex gap-3">
              <button onClick={() => setConfirmDelete(false)}
                className="flex-1 px-4 py-2.5 text-sm font-medium text-gray-700 bg-gray-100 rounded-xl hover:bg-gray-200 transition">
                {t("btnAnnuler")}
              </button>
              <button onClick={deleteProduct} disabled={deleting}
                className="flex-1 px-4 py-2.5 text-sm font-medium text-white bg-red-600 rounded-xl hover:bg-red-700 transition disabled:opacity-50">
                {deleting ? t("suppression") : t("btnSupprimer")}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Deactivation / reactivation confirmation */}
      {confirmToggle && canManage && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md p-6">
            <div className="flex items-center gap-3 mb-4">
              <div className={`w-10 h-10 rounded-full flex items-center justify-center flex-shrink-0 ${product.is_active ? "bg-amber-100" : "bg-emerald-100"}`}>
                <AlertTriangle className={`w-5 h-5 ${product.is_active ? "text-amber-600" : "text-emerald-600"}`} />
              </div>
              <h3 className="font-semibold text-gray-900">{product.is_active ? "Désactiver ce produit ?" : "Réactiver ce produit ?"}</h3>
            </div>
            <div className="text-sm text-gray-600 bg-gray-50 rounded-lg px-4 py-3 mb-5 space-y-1.5">
              <p><span className="font-semibold">{product.name}</span></p>
              {product.is_active ? (
                <>
                  <p>Un produit désactivé ne peut plus être ajouté à un devis ni vendu.</p>
                  <p>Il reste visible dans l&apos;historique (devis, factures, mouvements) et dans les écrans de stock tant qu&apos;il détient du stock. Vous pourrez le réactiver à tout moment.</p>
                </>
              ) : (
                <p>Le produit pourra de nouveau être sélectionné dans les devis et vendu.</p>
              )}
            </div>
            {toggleError && (
              <p className="text-xs text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2 mb-3">{toggleError}</p>
            )}
            <div className="flex gap-3">
              <button onClick={() => setConfirmToggle(false)}
                className="flex-1 px-4 py-2.5 text-sm font-medium text-gray-700 bg-gray-100 rounded-xl hover:bg-gray-200 transition">
                {t("btnAnnuler")}
              </button>
              <button onClick={toggleActive} disabled={toggling}
                className={`flex-1 px-4 py-2.5 text-sm font-medium text-white rounded-xl transition disabled:opacity-50 ${product.is_active ? "bg-amber-600 hover:bg-amber-700" : "bg-emerald-600 hover:bg-emerald-700"}`}>
                {toggling ? "…" : product.is_active ? "Désactiver" : "Réactiver"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
