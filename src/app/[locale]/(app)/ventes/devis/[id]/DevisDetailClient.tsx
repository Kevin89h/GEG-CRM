"use client"

import { useState, useRef } from "react"
import { useRouter } from "next/navigation"
import { useTranslations } from "next-intl"
import { CheckCircle, Receipt, X, Printer, ArrowLeft, RotateCcw, Truck, Plus, Trash2, Copy } from "lucide-react"
import Link from "next/link"
import { Button } from "@/components/ui/Button"
import { Modal } from "@/components/ui/Modal"
import { getCompanyClientBrowser } from "@/lib/supabase/company-client-browser"
import { formatDate, formatNumber } from "@/lib/utils"
import DocumentLayout from "@/components/print/DocumentLayout"
import ActivityLog from "@/components/ActivityLog"
import ShareButton from "@/components/ShareButton"
import { PROJECT_OPTIONS } from "@/lib/projects"
import StockAlert, { type Availability } from "@/components/sales/StockAlert"
import { TC_FIELDS, effectiveTerms, type QuoteTerms } from "@/lib/quote-terms"
import { usePerms } from "@/components/PermissionsProvider"
import DoublonDialog, { type Similar } from "@/components/stock/DoublonDialog"

interface Line {
  id: string
  description: string
  quantity: number
  unit_price: number
  discount: number
  tva_exempt?: boolean | null
  line_type?: string | null
  qty_delivered?: number | null
  product_id?: string | null
  product: { name: string; reference: string | null } | null
  unit?: { name: string } | null
}

interface Order {
  id: string
  number: string
  status: string
  currency: string
  valid_until: string | null
  notes: string | null
  additional_info: string | null
  created_at: string
  date_order?: string | null
  payment_terms?: string | null
  client_order_ref?: string | null
  tva?: boolean | null
  title?: string | null
  project_code?: string | null
  commission_client?: number | null
  conditions_generales?: string | null
  terms_conditions?: QuoteTerms | null
  account: { id: string; name: string; country: string | null } | null
  contact: { id: string; first_name: string; last_name: string } | null
  salesperson?: { full_name: string } | null
  lines: Line[]
}

interface ProductOption {
  id: string
  name: string
  reference: string | null
  sale_price: number | null
  image_url: string | null
  unit: { name: string } | null
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
interface Props { order: Order; locale: string; docSettings?: Record<string, any>; invoiceCount?: number; activeInvoiceCount?: number; firstInvoiceId?: string | null; deliveryCount?: number; allProducts?: ProductOption[] }

function getStepIndex(status: string) {
  if (status === "draft") return 0
  if (status === "confirmed") return 2
  if (status === "invoiced") return 3
  return -1 // cancelled
}

export default function DevisDetailClient({ order, locale, docSettings = {}, invoiceCount = 0, activeInvoiceCount = 0, firstInvoiceId = null, deliveryCount = 0, allProducts = [] }: Props) {
  const t = useTranslations("devis")
  const router = useRouter()
  const { can } = usePerms()
  const [loading, setLoading] = useState(false)
  // Refusals are shown on the page, next to the actions; a refused value is put back as recorded
  const [error, setError] = useState<string | null>(null)
  const [rev, setRev] = useState(0)
  const errorRef = useRef<HTMLDivElement>(null)
  function showError(message: string) {
    setError(message)
    setTimeout(() => errorRef.current?.scrollIntoView({ behavior: "smooth", block: "center" }), 50)
  }
  const [avail, setAvail] = useState<Record<string, Availability>>({})
  const [dup, setDup] = useState<{ message: string; similaires: Similar[] } | null>(null)
  const [addingLine, setAddingLine] = useState(false)
  const selectingProductRef = useRef(false)
  const [activeTab, setActiveTab] = useState<"lines" | "other" | "notes">("lines")
  const [tva, setTva] = useState<boolean>(order.tva ?? false)
  const [lines, setLines] = useState<Line[]>(order.lines)
  const [productSearch, setProductSearch] = useState<Record<string, string>>({})
  const [orderFields, setOrderFields] = useState({
    payment_terms: order.payment_terms ?? "",
    valid_until: order.valid_until ?? "",
    client_order_ref: order.client_order_ref ?? "",
    currency: order.currency ?? "GNF",
    project_code: order.project_code ?? "",
    date_order: order.date_order ?? order.created_at.slice(0, 10),
  })
  const [notes, setNotes] = useState(order.notes ?? "")
  const [notesSaving, setNotesSaving] = useState(false)
  const [additionalInfo, setAdditionalInfo] = useState(order.additional_info ?? "")
  const [additionalInfoSaving, setAdditionalInfoSaving] = useState(false)
  const [editingAccount, setEditingAccount] = useState(false)
  const [accountSearch, setAccountSearch] = useState("")
  const [accountsList, setAccountsList] = useState<{ id: string; name: string }[]>([])
  const [savingAccount, setSavingAccount] = useState(false)
  const [currentAccount, setCurrentAccount] = useState(order.account)
  const [creatingAccount, setCreatingAccount] = useState(false)
  const [newAccountName, setNewAccountName] = useState("")
  const [savingNewAccount, setSavingNewAccount] = useState(false)
  const [cancelModalOpen, setCancelModalOpen] = useState(false)
  const [resetToDraftModalOpen, setResetToDraftModalOpen] = useState(false)

  // Sends a PATCH to the quote and shows the server error message on failure
  async function patchOrder(body: Record<string, unknown>, url = `/api/devis/${order.id}`): Promise<boolean> {
    try {
      const res = await fetch(url, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      })
      if (!res.ok) {
        const json = await res.json().catch(() => ({}))
        showError(json.error ?? `Erreur lors de l'enregistrement (${res.status})`)
        return false
      }
      return true
    } catch {
      showError("Erreur réseau lors de l'enregistrement")
      return false
    }
  }

  async function loadAccounts(q = "") {
    const res = await fetch(`/api/accounts?q=${encodeURIComponent(q)}`)
    if (res.ok) {
      const json = await res.json()
      setAccountsList((json.data ?? json) as { id: string; name: string }[])
    }
  }

  async function createAndSelectAccount() {
    if (!newAccountName.trim()) return
    setSavingNewAccount(true)
    const res = await fetch("/api/accounts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: newAccountName.trim(), type: "enterprise" }),
    })
    if (res.ok) {
      const created = await res.json()
      const id = created.id ?? created.data?.id
      if (id) await saveAccount(id, newAccountName.trim())
    }
    setCreatingAccount(false)
    setNewAccountName("")
    setSavingNewAccount(false)
  }

  async function saveAccount(accountId: string, accountName: string) {
    setSavingAccount(true)
    const ok = await patchOrder({ account_id: accountId })
    if (ok) {
      setCurrentAccount({ id: accountId, name: accountName, country: currentAccount?.country ?? null })
      setEditingAccount(false)
      setAccountSearch("")
    }
    setSavingAccount(false)
  }

  const filteredAccounts = accountsList.filter(a =>
    a.name.toLowerCase().includes(accountSearch.toLowerCase())
  ).slice(0, 8)

  async function saveNotes(value: string) {
    setNotesSaving(true)
    await patchOrder({ notes: value || null })
    setNotesSaving(false)
  }

  async function saveAdditionalInfo(value: string) {
    setAdditionalInfoSaving(true)
    await patchOrder({ additional_info: value || null })
    setAdditionalInfoSaving(false)
  }
  const isInvoiced = order.status === "invoiced"
  const isCancelled = order.status === "cancelled"
  const isDraft = !isInvoiced && !isCancelled
  // Display only (D2): fields and lines are editable only with "devis.modifier"
  const canModify = can("devis.modifier")
  const canEdit = isDraft && canModify
  // E1: an invoiced quote is fully frozen, only the project stays editable
  // F3: a cancelled quote is entirely read-only, project included (server answers 409)
  const canEditUnlessInvoiced = canModify && !isInvoiced && !isCancelled
  const canEditProject = canModify && !isCancelled

  const PAYMENT_TERMS_LABELS: Record<string, string> = {
    immediate: t("paymentImmediate"),
    "15j": t("payment15j"),
    "21j": "21 jours",
    "30j": t("payment30j"),
    "45j": t("payment45j"),
    "60j": t("payment60j"),
    avance: t("paymentAdvance"),
  }

  const STEPS = [
    { key: "draft", label: t("stepDraft") },
    { key: "confirmed", label: t("stepConfirmed") },
    { key: "invoiced_pending", label: t("stepToInvoice") },
    { key: "invoiced", label: t("stepInvoiced") },
  ]

  const tabs = [
    { key: "lines", label: t("tabLines") },
    { key: "other", label: t("tabOther") },
    { key: "notes", label: t("tabNotes") },
  ] as const

  function getStockStatus(productId: string | null | undefined, qty: number): "ok" | "low" | "none" {
    if (!productId) return "ok"
    // same figures as the availability panel (AR-1), the reservation of this quote excluded
    const a = avail[productId]
    if (!a || a.immediat >= qty) return "ok"
    return a.commercial >= qty ? "low" : "none"
  }


  function lineTotal(l: Line) {
    return l.quantity * l.unit_price * (1 - l.discount / 100)
  }
  const total = lines.reduce((s, l) => s + lineTotal(l), 0)
  const totalTaxable = lines.filter(l => !l.tva_exempt).reduce((s, l) => s + lineTotal(l), 0)
  const tvaAmount = tva ? totalTaxable * 0.18 : 0
  const totalTTC = total + tvaAmount

  async function duplicate() {
    setLoading(true)
    const res = await fetch(`/api/devis/${order.id}/duplicate`, { method: "POST" })
    const json = await res.json()
    setLoading(false)
    if (json.id) router.push(`/${locale}/ventes/devis/${json.id}`)
  }

  async function toggleTva() {
    if (!canEditUnlessInvoiced) return
    const newVal = !tva
    setTva(newVal)
    const ok = await patchOrder({ tva: newVal })
    if (!ok) setTva(!newVal)
  }

  async function toggleLineExempt(lineId: string) {
    if (!canEditUnlessInvoiced) return
    const line = lines.find(l => l.id === lineId)
    if (!line) return
    const newVal = !line.tva_exempt
    setLines(prev => prev.map(l => l.id === lineId ? { ...l, tva_exempt: newVal } : l))
    const ok = await patchOrder({ tva_exempt: newVal }, `/api/devis/${order.id}/lines/${lineId}`)
    if (!ok) setLines(prev => prev.map(l => l.id === lineId ? { ...l, tva_exempt: !newVal } : l))
  }

  async function updateLine(lineId: string, field: "description" | "quantity" | "unit_price" | "discount", value: string) {
    const next = field === "description" ? value : parseFloat(value) || 0
    const before = lines.find(l => l.id === lineId)
    if (!before || before[field] === next) return
    setError(null)
    setLines(prev => prev.map(l => l.id === lineId ? { ...l, [field]: next } : l))
    const ok = await patchOrder({ [field]: next }, `/api/devis/${order.id}/lines/${lineId}`)
    if (!ok) { setLines(prev => prev.map(l => l.id === lineId ? { ...l, [field]: before[field] } : l)); setRev(r => r + 1) }
  }

  async function deleteLine(lineId: string) {
    setError(null)
    const res = await fetch(`/api/devis/${order.id}/lines/${lineId}`, { method: "DELETE" })
    if (!res.ok) {
      const json = await res.json().catch(() => ({}))
      showError(json.error ?? "Ligne non supprimée")
      return
    }
    setLines(prev => prev.filter(l => l.id !== lineId))
  }

  // R1: a new line is created from its catalogue sheet (designation and price of the sheet), never as a free line
  const [newLineSearch, setNewLineSearch] = useState("")
  async function addLine(productId: string) {
    if (addingLine) return
    const p = allProducts.find(x => x.id === productId)
    if (!p) return
    setAddingLine(true)
    try {
      const res = await fetch(`/api/devis/${order.id}/lines`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ product_id: p.id, description: p.name, quantity: 1, unit_price: p.sale_price ?? 0, discount: 0 }),
      })
      const data = await res.json()
      if (!res.ok) {
        showError(data.error ?? `Ligne non ajoutée (${res.status})`)
        return
      }
      setLines(prev => [...prev, { ...data, product: { name: p.name, reference: p.reference }, unit: p.unit, tva_exempt: false }])
      setNewLineSearch("")
    } finally {
      setAddingLine(false)
    }
  }

  async function selectProduct(lineId: string, productId: string) {
    const p = allProducts.find(p => p.id === productId)
    if (!p) return
    selectingProductRef.current = false
    setProductSearch(prev => ({ ...prev, [lineId]: "" }))
    // R1: linking an existing FREE line to its sheet keeps the negotiated designation and price of the line
    const current = lines.find(l => l.id === lineId) as { product_id?: string | null } | undefined
    if (current && !current.product_id) {
      const res = await fetch(`/api/devis/${order.id}/lines/${lineId}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ product_id: productId }) })
      if (!res.ok) { const j = await res.json().catch(() => ({})); showError(j.error ?? "Rattachement impossible"); return }
      setLines(prev => prev.map(l => l.id === lineId ? { ...l, product_id: productId, product: { name: p.name, reference: p.reference }, unit: p.unit } : l))
      return
    }
    const ok = await patchOrder({ product_id: productId, description: p.name, unit_price: p.sale_price ?? 0 }, `/api/devis/${order.id}/lines/${lineId}`)
    if (!ok) { setRev(r => r + 1); return }
    setRev(r => r + 1)
    setLines(prev => prev.map(l => l.id === lineId ? {
      ...l,
      product_id: productId,
      description: p.name,
      unit_price: p.sale_price ?? l.unit_price,
      product: { name: p.name, reference: p.reference },
      unit: p.unit,
    } : l))
  }

  // REG-09: the conditions printed on the quote, editable while it is neither invoiced nor cancelled
  const [terms, setTerms] = useState<QuoteTerms>(() => effectiveTerms(order.terms_conditions))
  const [general, setGeneral] = useState(order.conditions_generales ?? "")
  const [termsMsg, setTermsMsg] = useState<string | null>(null)
  async function saveConditions(nextTerms: QuoteTerms, nextGeneral: string) {
    setTermsMsg(null)
    const res = await fetch(`/api/devis/${order.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ terms_conditions: nextTerms, conditions_generales: nextGeneral.trim() || null }) })
    const j = await res.json().catch(() => ({}))
    setTermsMsg(res.ok ? "Conditions enregistrées : elles seront imprimées sur le devis." : (j.error ?? "Enregistrement impossible"))
  }

  // Sends only the changed field: for project_code the body is exactly { project_code }
  async function updateOrderField(field: string, value: string) {
    setOrderFields(prev => ({ ...prev, [field]: value }))
    await patchOrder({ [field]: value || null })
  }

  async function confirm() {
    setDup(null)
    setError(null)
    setLoading(true)
    const res = await fetch(`/api/devis/${order.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "confirmed" }),
    })
    if (!res.ok) {
      const json = await res.json()
      // AR-11 : doublon possible → seconde validation par un Admin
      if (json.code === "doublon") { setDup({ message: json.error, similaires: json.similaires ?? [] }); setLoading(false); return }
      showError(json.error ?? "Erreur lors de la confirmation")
      setLoading(false)
      return
    }
    router.refresh()
    setLoading(false)
  }

  async function cancel() {
    setCancelModalOpen(false)
    setLoading(true)
    const res = await fetch(`/api/devis/${order.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "cancelled" }),
    })
    if (!res.ok) {
      const json = await res.json()
      showError(json.error ?? "Erreur lors de l'annulation")
      setLoading(false)
      return
    }
    router.refresh()
    setLoading(false)
  }

  async function resetToDraft() {
    setResetToDraftModalOpen(false)
    setLoading(true)
    const res = await fetch(`/api/devis/${order.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "draft" }),
    })
    if (!res.ok) {
      const json = await res.json()
      showError(json.error ?? "Erreur lors de la remise en brouillon")
      setLoading(false)
      return
    }
    router.refresh()
    setLoading(false)
  }

  async function createInvoice() {
    setLoading(true)
    const { supabase } = getCompanyClientBrowser()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) { setLoading(false); return }

    const res = await fetch(`/api/devis/${order.id}/create-invoice`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      // the server reads the quote itself: the invoice is the quote as recorded
      body: JSON.stringify({ user_id: user.id }),
    })
    const json = await res.json()
    if (!res.ok) {
      showError(json.error ?? "Erreur lors de la création de la facture")
      setLoading(false)
      return
    }
    router.push(`/${locale}/ventes/factures/${json.invoiceId}`)
  }

  const stepIndex = getStepIndex(order.status)
  // CH-07 / AR-1: every invoice of this invoiced quote is cancelled: it may be cancelled, which releases its reservation
  const orphanInvoiced = isInvoiced && activeInvoiceCount === 0

  return (
    <div className="max-w-5xl mx-auto">
      {dup && <DoublonDialog kind="devis" docId={order.id} message={dup.message} similaires={dup.similaires} onClose={() => setDup(null)} onApproved={confirm} />}
      <Link href={`/${locale}/ventes/devis`} className="inline-flex items-center gap-1.5 text-sm text-gray-500 hover:text-gray-800 mb-4 transition-colors">
        <ArrowLeft className="w-4 h-4" /> {t("backToQuotes")}
      </Link>

      {/* Header */}
      <div className="flex items-start justify-between mb-4">
        <div>
          <div className="flex items-center gap-3 mb-1">
            <h1 className="text-2xl font-bold text-gray-900 font-mono">{order.number}</h1>
            {isCancelled && (
              <span className="text-xs px-2.5 py-1 rounded-full font-medium bg-red-100 text-red-600">{t("statusCancelled")}</span>
            )}
          </div>
          <p className="text-gray-500 text-sm">{t("createdOn")} {formatDate(order.created_at, locale)}</p>
          {isCancelled && (
            <p className="mt-1 text-xs text-red-600">Devis annulé : non modifiable (numéro et historique conservés)</p>
          )}

          {/* Smart buttons : factures & livraisons liées */}
          {(invoiceCount > 0 || deliveryCount > 0) && (
            <div className="flex items-center gap-2 mt-3">
              {invoiceCount > 0 && (
                <Link
                  href={firstInvoiceId ? `/${locale}/ventes/factures/${firstInvoiceId}` : `/${locale}/ventes/factures`}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-gray-200 bg-white hover:bg-blue-50 hover:border-blue-300 text-sm text-gray-700 transition-colors shadow-sm"
                >
                  <Receipt className="w-4 h-4 text-blue-500" />
                  <span className="font-semibold text-blue-600">{invoiceCount}</span>
                  <span>{t("invoice")}{invoiceCount > 1 ? t("invoicePlural") : ""}</span>
                </Link>
              )}
              {deliveryCount > 0 && (
                <Link
                  href={`/${locale}/ventes/bons-livraison?order=${order.id}`}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-gray-200 bg-white hover:bg-emerald-50 hover:border-emerald-300 text-sm text-gray-700 transition-colors shadow-sm"
                >
                  <Truck className="w-4 h-4 text-emerald-500" />
                  <span className="font-semibold text-emerald-600">{deliveryCount}</span>
                  <span>{t("delivery")}{deliveryCount > 1 ? t("deliveryPlural") : ""}</span>
                </Link>
              )}
            </div>
          )}
        </div>

        {/* Actions */}
        <div className="flex gap-2 flex-wrap justify-end">
          <a
            href={`/${locale}/ventes/devis/${order.id}/pdf`}
            target="_blank"
            className="inline-flex items-center gap-2 px-3 py-2 text-sm rounded-lg border border-gray-200 text-gray-600 hover:bg-gray-50"
          >
            <Printer className="w-4 h-4" /> {t("printPdf")}
          </a>
          <ShareButton
            documentId={order.id}
            number={order.number}
            clientName={order.account?.name}
            type="devis"
          />
          {/* Opens the delivery note creation form: needs "livraisons.creer" */}
          {order.status === "confirmed" && can("livraisons.creer") && (
            <a
              href={`/${locale}/ventes/devis/${order.id}/bon-livraison`}
              target="_blank"
              className="inline-flex items-center gap-2 px-3 py-2 text-sm rounded-lg border border-gray-200 text-gray-600 hover:bg-gray-50"
            >
              <Receipt className="w-4 h-4" /> {t("deliverySlip")}
            </a>
          )}

          {/* Duplicate: needs "devis.creer" */}
          {can("devis.creer") && (
            <Button variant="secondary" onClick={duplicate} disabled={loading}>
              <Copy className="w-4 h-4" /> Dupliquer
            </Button>
          )}

          {/* Reset to draft: only from confirmed, never for an invoiced or cancelled quote (F3) */}
          {order.status === "confirmed" && canModify && (
            <Button variant="secondary" onClick={() => setResetToDraftModalOpen(true)} disabled={loading}>
              <RotateCcw className="w-4 h-4" /> {t("resetToDraft")}
            </Button>
          )}
          {/* Cancel: from draft or confirmed, never for an invoiced quote */}
          {(["draft", "confirmed"].includes(order.status) || orphanInvoiced) && can("devis.annuler") && (
            <Button variant="danger" onClick={() => setCancelModalOpen(true)} disabled={loading}>
              <X className="w-4 h-4" /> {t("cancel")}
            </Button>
          )}
          {order.status === "draft" && can("devis.confirmer") && (
            <Button onClick={confirm} disabled={loading}>
              <CheckCircle className="w-4 h-4" /> {t("confirm")}
            </Button>
          )}
          {order.status === "confirmed" && can("factures.creer") && (
            <Button onClick={createInvoice} disabled={loading}>
              <Receipt className="w-4 h-4" /> {loading ? t("creating") : t("createInvoice")}
            </Button>
          )}
        </div>
      </div>

      {error && (
        <div ref={errorRef} role="alert" data-testid="devis-erreur" className="mb-4 flex items-start justify-between gap-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          <span>{error}</span>
          <button onClick={() => setError(null)} aria-label="Fermer" className="text-red-400 hover:text-red-600">✕</button>
        </div>
      )}
      {orphanInvoiced && (
        <div data-testid="devis-sans-facture" className="mb-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
          Toutes les factures de ce devis sont annulées. Ses marchandises restent réservées tant qu&apos;il n&apos;est pas annulé. Pour vendre à nouveau, dupliquez le devis puis annulez celui-ci.
        </div>
      )}

      {/* Stepper Odoo style */}
      {!isCancelled && (
        <div className="bg-white rounded-xl border border-gray-100 shadow-sm p-4 mb-4">
          <div className="flex items-center">
            {STEPS.map((step, i) => {
              const isActive = i === stepIndex
              const isDone = i < stepIndex
              return (
                <div key={step.key} className="flex items-center flex-1 last:flex-none">
                  <div className={`flex items-center gap-2 text-sm font-medium transition-colors ${
                    isActive ? "text-blue-600" : isDone ? "text-gray-700" : "text-gray-400"
                  }`}>
                    <div className={`w-6 h-6 rounded-full flex items-center justify-center text-xs border-2 transition-colors ${
                      isActive
                        ? "border-blue-600 bg-blue-600 text-white"
                        : isDone
                        ? "border-gray-400 bg-gray-400 text-white"
                        : "border-gray-200 bg-white text-gray-400"
                    }`}>
                      {isDone ? "✓" : i + 1}
                    </div>
                    <span>{step.label}</span>
                  </div>
                  {i < STEPS.length - 1 && (
                    <div className={`flex-1 h-0.5 mx-3 ${i < stepIndex ? "bg-gray-400" : "bg-gray-200"}`} />
                  )}
                </div>
              )
            })}
          </div>
        </div>
      )}

      {/* Infos client */}
      <div className="bg-white rounded-xl border border-gray-100 shadow-sm p-6 mb-4">
        <div className="grid grid-cols-2 gap-x-8 gap-y-4">
          <div className="space-y-4">
            <div>
              <p className="text-xs text-gray-400 mb-0.5">{t("fieldClient")}</p>
              {editingAccount ? (
                <div className="relative">
                  <input
                    autoFocus
                    type="text"
                    value={accountSearch}
                    onChange={e => { setAccountSearch(e.target.value); loadAccounts(e.target.value) }}
                    placeholder="Rechercher un client..."
                    className="w-56 text-sm border border-blue-300 rounded-lg px-3 py-1.5 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                  <div className="absolute z-50 mt-1 w-56 bg-white border border-gray-200 rounded-lg shadow-lg max-h-52 overflow-y-auto">
                    {filteredAccounts.map(a => (
                      <button key={a.id} onClick={() => saveAccount(a.id, a.name)} disabled={savingAccount}
                        className="w-full text-left px-3 py-2 text-sm hover:bg-blue-50 transition">
                        {a.name}
                      </button>
                    ))}
                    {creatingAccount ? (
                      <div className="px-3 py-2 border-t border-gray-100">
                        <input
                          autoFocus
                          type="text"
                          value={newAccountName}
                          onChange={e => setNewAccountName(e.target.value)}
                          onKeyDown={e => { if (e.key === "Enter") createAndSelectAccount(); if (e.key === "Escape") setCreatingAccount(false) }}
                          placeholder="Nom du client..."
                          className="w-full text-sm border border-blue-300 rounded px-2 py-1 focus:outline-none focus:ring-1 focus:ring-blue-500"
                        />
                        <div className="flex gap-2 mt-1.5">
                          <button onClick={createAndSelectAccount} disabled={savingNewAccount || !newAccountName.trim()}
                            className="text-xs px-2 py-1 bg-blue-600 text-white rounded hover:bg-blue-700 disabled:opacity-50">
                            {savingNewAccount ? "..." : "Créer"}
                          </button>
                          <button onClick={() => { setCreatingAccount(false); setNewAccountName("") }}
                            className="text-xs text-gray-400 hover:text-gray-600">Annuler</button>
                        </div>
                      </div>
                    ) : can("comptes.creer") && (
                      <button onClick={() => setCreatingAccount(true)}
                        className="w-full text-left px-3 py-2 text-sm text-blue-600 hover:bg-blue-50 border-t border-gray-100 flex items-center gap-1.5 transition">
                        <span className="font-bold">+</span> Nouveau client
                      </button>
                    )}
                  </div>
                  <button onClick={() => { setEditingAccount(false); setAccountSearch(""); setCreatingAccount(false) }} className="ml-2 text-xs text-gray-400 hover:text-gray-600">Annuler</button>
                </div>
              ) : !canEditUnlessInvoiced ? (
                <p className="text-sm text-gray-900">{currentAccount?.name ?? "—"}</p>
              ) : (
                <button
                  onClick={() => { setEditingAccount(true); loadAccounts("") }}
                  className="text-sm text-left group text-gray-900 hover:text-blue-600 hover:underline cursor-pointer"
                >
                  {currentAccount?.name ?? "—"}
                  <span className="ml-1 opacity-0 group-hover:opacity-100 text-blue-400 text-xs">✎</span>
                </button>
              )}
            </div>
            {order.contact && (
              <Field label={t("fieldContact")} value={`${order.contact.first_name} ${order.contact.last_name}`} />
            )}
            {order.salesperson && (
              <Field label={t("fieldSalesperson")} value={order.salesperson.full_name} />
            )}
            <div>
              <p className="text-xs text-gray-400 mb-0.5">{t("fieldClientRef")}</p>
              {canEdit ? (
                <input
                  className="w-full text-sm text-gray-900 bg-transparent border-b border-gray-200 hover:border-gray-400 focus:border-blue-500 focus:outline-none py-0.5"
                  value={orderFields.client_order_ref}
                  onChange={e => setOrderFields(p => ({ ...p, client_order_ref: e.target.value }))}
                  onBlur={e => updateOrderField("client_order_ref", e.target.value)}
                  placeholder="Réf. commande client..."
                />
              ) : (
                <p className="text-sm text-gray-900 font-mono">{order.client_order_ref ?? "—"}</p>
              )}
            </div>
          </div>
          <div className="space-y-4">
            {/* Order date stays editable until the quote is invoiced (or cancelled) */}
            {canEdit ? (
              <div>
                <p className="text-xs font-medium text-gray-400 uppercase tracking-wide mb-0.5">{t("fieldOrderDate")}</p>
                <input
                  type="date"
                  className="text-sm font-semibold text-gray-900 bg-transparent border-b border-gray-200 hover:border-gray-400 focus:border-blue-500 focus:outline-none py-0.5"
                  value={orderFields.date_order}
                  onChange={e => setOrderFields(p => ({ ...p, date_order: e.target.value }))}
                  onBlur={e => { if (e.target.value) updateOrderField("date_order", e.target.value) }}
                />
              </div>
            ) : (
              <Field label={t("fieldOrderDate")} value={order.date_order ? formatDate(order.date_order, locale) : formatDate(order.created_at, locale)} />
            )}
            <div>
              <p className="text-xs text-gray-400 mb-0.5">{t("fieldExpiry")}</p>
              {canEdit ? (
                <input
                  type="date"
                  className="text-sm text-gray-900 bg-transparent border-b border-gray-200 hover:border-gray-400 focus:border-blue-500 focus:outline-none py-0.5"
                  value={orderFields.valid_until}
                  onChange={e => setOrderFields(p => ({ ...p, valid_until: e.target.value }))}
                  onBlur={e => updateOrderField("valid_until", e.target.value)}
                />
              ) : (
                <p className="text-sm text-gray-900">{order.valid_until ? formatDate(order.valid_until, locale) : "—"}</p>
              )}
            </div>
            <div>
              <p className="text-xs text-gray-400 mb-0.5">{t("fieldPaymentTerms")}</p>
              {canEdit ? (
                <select
                  className="text-sm text-gray-900 bg-transparent border-b border-gray-200 hover:border-gray-400 focus:border-blue-500 focus:outline-none py-0.5 w-full"
                  value={orderFields.payment_terms}
                  onChange={e => { setOrderFields(p => ({ ...p, payment_terms: e.target.value })); updateOrderField("payment_terms", e.target.value) }}
                >
                  <option value="">— Choisir —</option>
                  {Object.entries(PAYMENT_TERMS_LABELS).map(([k, v]) => (
                    <option key={k} value={k}>{v}</option>
                  ))}
                </select>
              ) : (
                <p className="text-sm text-gray-900">{order.payment_terms ? (PAYMENT_TERMS_LABELS[order.payment_terms] ?? order.payment_terms) : "—"}</p>
              )}
            </div>
            <div>
              <p className="text-xs text-gray-400 mb-0.5">{t("fieldCurrency")}</p>
              {canEdit ? (
                <select
                  className="text-sm text-gray-900 bg-transparent border-b border-gray-200 hover:border-gray-400 focus:border-blue-500 focus:outline-none py-0.5 w-full"
                  value={orderFields.currency}
                  onChange={e => { setOrderFields(p => ({ ...p, currency: e.target.value })); updateOrderField("currency", e.target.value) }}
                >
                  {(["GNF","USD","EUR","GBP","XOF","SGD","CNY"] as const).map(c => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
              ) : (
                <p className="text-sm text-gray-900 font-medium">{orderFields.currency}</p>
              )}
            </div>
            {/* The project only classifies the quote for reporting: editable even when invoiced (E1), never when cancelled (F3) */}
            <div>
              <p className="text-xs text-gray-400 mb-0.5">Projet</p>
              <select
                className="text-sm text-gray-900 bg-transparent border-b border-gray-200 hover:border-gray-400 focus:border-blue-500 focus:outline-none py-0.5 w-full disabled:border-transparent disabled:appearance-none"
                value={orderFields.project_code}
                onChange={e => updateOrderField("project_code", e.target.value)}
                disabled={!canEditProject}
              >
                <option value="">—</option>
                {PROJECT_OPTIONS.map(p => (
                  <option key={p.value} value={p.value}>{p.label}</option>
                ))}
              </select>
            </div>
            {order.commission_client != null && <Field label="Commission client" value={`${order.commission_client}%`} />}
          </div>
        </div>
        {order.title && (
          <div className="px-6 pb-4 border-t border-gray-100 pt-3 space-y-2">
            <div>
              <p className="text-xs text-gray-400">Sujet</p>
              <p className="text-sm font-medium text-gray-900">{order.title}</p>
            </div>
          </div>
        )}
        {/* REG-09: conditions printed on the quote (PDF and print), exactly as entered here */}
        <div className="px-6 pb-4 border-t border-gray-100 pt-3" data-testid="quote-conditions">
          <p className="text-xs font-medium text-gray-400 uppercase tracking-wide mb-2">Conditions imprimées sur le devis</p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {TC_FIELDS.map(f => (
              <label key={f.key} className="text-xs text-gray-500">
                {f.label}
                {isDraft ? (
                  <input value={terms[f.key] ?? ""} onChange={e => setTerms(t => ({ ...t, [f.key]: e.target.value }))} onBlur={() => saveConditions(terms, general)}
                    className="mt-0.5 w-full px-2 py-1 text-sm text-gray-900 border border-gray-200 rounded" />
                ) : (
                  <span className="block text-sm text-gray-900">{terms[f.key] || "—"}</span>
                )}
              </label>
            ))}
          </div>
          <label className="mt-2 block text-xs text-gray-500">
            Conditions générales
            {isDraft ? (
              <textarea rows={3} value={general} onChange={e => setGeneral(e.target.value)} onBlur={() => saveConditions(terms, general)}
                className="mt-0.5 w-full px-2 py-1 text-sm text-gray-900 border border-gray-200 rounded" />
            ) : (
              <span className="block text-sm text-gray-700 whitespace-pre-line">{general || "—"}</span>
            )}
          </label>
          {termsMsg && <p className="mt-1 text-xs text-gray-500">{termsMsg}</p>}
        </div>
      </div>

      {/* Onglets */}
      <div className="bg-white rounded-xl border border-gray-100 shadow-sm">
        <div className="flex border-b border-gray-100">
          {tabs.map(tab => (
            <button
              key={tab.key}
              onClick={() => setActiveTab(tab.key)}
              className={`px-5 py-3 text-sm font-medium transition-colors border-b-2 -mb-px ${
                activeTab === tab.key
                  ? "border-blue-600 text-blue-600"
                  : "border-transparent text-gray-500 hover:text-gray-700"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {activeTab === "lines" && (
          <div>
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-gray-50 border-b border-gray-100">
                  <th className="text-left px-4 py-3 font-medium text-gray-600">{t("colDescription")}</th>
                  <th className="text-right px-4 py-3 font-medium text-gray-600">{t("colQty")}</th>
                  <th className="text-right px-4 py-3 font-medium text-gray-600">{t("colUnitPrice")}</th>
                  <th className="text-right px-4 py-3 font-medium text-gray-600">{t("colDiscount")} %</th>
                  <th className="text-right px-4 py-3 font-medium text-gray-600">{t("colStock")}</th>
                  {tva && <th className="text-center px-4 py-3 font-medium text-gray-600 text-xs">Sans TVA</th>}
                  <th className="text-right px-4 py-3 font-medium text-gray-600">{t("colSubtotal")}</th>
                  {canEdit && <th className="px-2 py-3" />}
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-50">
                {lines.map(l => (
                  l.line_type === "comment" ? (
                  <tr key={`${l.id}-${rev}`} data-testid="ligne-note">
                    <td colSpan={tva ? 7 : 6} className="px-4 py-2">
                      {canEdit ? (
                        <input defaultValue={l.description} aria-label="Note" onBlur={e => { if (e.target.value.trim()) updateLine(l.id, "description", e.target.value.trim()); else setRev(r => r + 1) }}
                          className="w-full text-sm italic text-gray-600 bg-transparent border-b border-transparent hover:border-gray-300 focus:border-blue-500 focus:outline-none py-0.5" />
                      ) : <p className="text-sm italic text-gray-600 whitespace-pre-line">{l.description}</p>}
                    </td>
                    {canEdit && (
                      <td className="px-2 py-2">
                        <button onClick={() => deleteLine(l.id)} className="text-gray-300 hover:text-red-500 transition-colors"><Trash2 className="w-4 h-4" /></button>
                      </td>
                    )}
                  </tr>
                  ) : (
                  <tr key={`${l.id}-${rev}`} className={l.tva_exempt ? "bg-gray-50/50" : ""}>
                    <td className="px-4 py-2">
                      {canEdit ? (
                        <div className="relative flex items-start gap-2">
                          {l.product_id && allProducts.find(p => p.id === l.product_id)?.image_url && (
                            <img
                              src={allProducts.find(p => p.id === l.product_id)!.image_url!}
                              alt=""
                              className="w-9 h-9 rounded object-cover border border-gray-100 flex-shrink-0 mt-0.5"
                            />
                          )}
                        <div className="relative flex-1">
                          <input
                            className="w-full text-sm font-medium text-gray-900 bg-transparent border-b border-transparent hover:border-gray-300 focus:border-blue-500 focus:outline-none py-0.5"
                            value={productSearch[l.id] !== undefined ? productSearch[l.id] : l.description}
                            onChange={e => setProductSearch(prev => ({ ...prev, [l.id]: e.target.value }))}
                            onBlur={e => {
                              if (selectingProductRef.current) return
                              if (!productSearch[l.id]) return
                              updateLine(l.id, "description", e.target.value)
                              setTimeout(() => setProductSearch(prev => { const n = { ...prev }; delete n[l.id]; return n }), 200)
                            }}
                            placeholder="Description ou produit..."
                          />
                          {productSearch[l.id] && productSearch[l.id].length > 0 && (() => {
                            const q = productSearch[l.id].toLowerCase()
                            const matches = allProducts.filter(p =>
                              p.name.toLowerCase().includes(q) || (p.reference ?? "").toLowerCase().includes(q)
                            ).slice(0, 8)
                            return matches.length > 0 ? (
                              <div className="absolute z-20 left-0 top-full mt-1 w-80 bg-white border border-gray-200 rounded-lg shadow-lg overflow-hidden">
                                {matches.map(p => (
                                  <button
                                    key={p.id}
                                    onMouseDown={() => { selectingProductRef.current = true; selectProduct(l.id, p.id) }}
                                    className="w-full text-left px-3 py-2 text-sm hover:bg-blue-50 flex items-center gap-2"
                                  >
                                    {p.image_url
                                      ? <img src={p.image_url} alt="" className="w-8 h-8 rounded object-cover border border-gray-100 flex-shrink-0" />
                                      : <div className="w-8 h-8 rounded bg-gray-100 flex-shrink-0" />
                                    }
                                    <span className="font-medium text-gray-900 truncate flex-1">{p.name}</span>
                                    <span className="text-gray-400 text-xs shrink-0">
                                      {p.sale_price != null ? `${formatNumber(p.sale_price)}` : ""}
                                      {p.reference ? ` · ${p.reference}` : ""}
                                    </span>
                                  </button>
                                ))}
                              </div>
                            ) : null
                          })()}
                        </div>
                        </div>
                      ) : (
                        <div className="flex items-start gap-2">
                          {l.product_id && (() => {
                            const img = allProducts.find(p => p.id === l.product_id)?.image_url
                            return img ? <img src={img} alt="" className="w-9 h-9 rounded object-cover border border-gray-100 flex-shrink-0" /> : null
                          })()}
                          <div>
                            <p className="font-medium text-gray-900">{l.description}</p>
                            {l.product?.reference && <p className="text-xs text-gray-400 font-mono">{l.product.reference}</p>}
                          </div>
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-2 text-right">
                      {canEdit ? (
                        <input
                          type="number" min="0" step="any"
                          className="w-20 text-sm text-right text-gray-900 bg-transparent border-b border-transparent hover:border-gray-300 focus:border-blue-500 focus:outline-none py-0.5"
                          defaultValue={l.quantity}
                          onBlur={e => updateLine(l.id, "quantity", e.target.value)}
                        />
                      ) : (
                        <span className="text-gray-700">{formatNumber(l.quantity)}</span>
                      )}
                    </td>
                    <td className="px-4 py-2 text-right">
                      {canEdit ? (
                        <input
                          type="number" min="0" step="any"
                          className="w-24 text-sm text-right text-gray-900 bg-transparent border-b border-transparent hover:border-gray-300 focus:border-blue-500 focus:outline-none py-0.5"
                          defaultValue={l.unit_price}
                          onBlur={e => updateLine(l.id, "unit_price", e.target.value)}
                        />
                      ) : (
                        <span className="text-gray-700">{formatNumber(l.unit_price)}</span>
                      )}
                    </td>
                    <td className="px-4 py-2 text-right">
                      {canEdit ? (
                        <input
                          type="number" min="0" max="100" step="any"
                          className="w-16 text-sm text-right text-gray-900 bg-transparent border-b border-transparent hover:border-gray-300 focus:border-blue-500 focus:outline-none py-0.5"
                          defaultValue={l.discount}
                          onBlur={e => updateLine(l.id, "discount", e.target.value)}
                        />
                      ) : (
                        <span className="text-gray-500">{l.discount > 0 ? `${l.discount}%` : "—"}</span>
                      )}
                    </td>
                    <td className="px-4 py-2 text-right">
                      {(() => {
                        const pid = (l as unknown as { product_id: string }).product_id
                        const status = getStockStatus(pid, Math.max(Number(l.quantity) - Number(l.qty_delivered ?? 0), 0))
                        if (!pid || !isDraft || !avail[pid]) return <span className="text-gray-300 text-xs">—</span>
                        if (status === "ok") return <span className="text-xs px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700 font-medium">✓ {t("stockOk")}</span>
                        if (status === "low") return <span className="text-xs px-2 py-0.5 rounded-full bg-amber-100 text-amber-700 font-medium">⚠ {t("stockAwaited")}</span>
                        return <span className="text-xs px-2 py-0.5 rounded-full bg-red-100 text-red-700 font-medium">✗ {t("stockShort")}</span>
                      })()}
                    </td>
                    {tva && (
                      <td className="px-4 py-2 text-center">
                        <button
                          onClick={() => toggleLineExempt(l.id)}
                          disabled={!canEditUnlessInvoiced}
                          title={l.tva_exempt ? "Cliquer pour appliquer la TVA" : "Cliquer pour exempter de TVA"}
                          className={`w-8 h-4 rounded-full transition-colors relative inline-flex items-center ${l.tva_exempt ? "bg-amber-400" : "bg-gray-200"}`}
                        >
                          <span className={`absolute w-3 h-3 rounded-full bg-white shadow transition-transform ${l.tva_exempt ? "translate-x-4" : "translate-x-0.5"}`} />
                        </button>
                      </td>
                    )}
                    <td className="px-4 py-2 text-right font-semibold text-gray-900">
                      {formatNumber(lineTotal(l))}
                    </td>
                    {canEdit && (
                      <td className="px-2 py-2">
                        <button
                          onClick={() => deleteLine(l.id)}
                          className="text-gray-300 hover:text-red-500 transition-colors"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </td>
                    )}
                  </tr>
                  )
                ))}
              </tbody>
            </table>
            {canEdit && (
              <div className="px-4 py-3 border-t border-gray-50">
                <div className="relative w-96 max-w-full">
                  <div className="flex items-center gap-1.5 text-sm text-blue-600">
                    <Plus className="w-4 h-4 shrink-0" />
                    <input
                      data-testid="add-line-search"
                      className="flex-1 text-sm bg-transparent border-b border-gray-200 focus:border-blue-500 focus:outline-none py-0.5 text-gray-900 placeholder:text-blue-600"
                      value={newLineSearch}
                      disabled={addingLine}
                      onChange={e => setNewLineSearch(e.target.value)}
                      placeholder={addingLine ? "Ajout..." : "Ajouter une ligne : tapez le nom ou le code de la fiche"}
                    />
                  </div>
                  {newLineSearch.trim().length > 0 && (() => {
                    const q = newLineSearch.trim().toLowerCase()
                    const matches = allProducts.filter(p => p.name.toLowerCase().includes(q) || (p.reference ?? "").toLowerCase().includes(q)).slice(0, 8)
                    return (
                      <div className="absolute z-20 left-0 top-full mt-1 w-full bg-white border border-gray-200 rounded-lg shadow-lg overflow-hidden">
                        {matches.length === 0 && <p className="px-3 py-2 text-xs text-gray-500">Aucune fiche trouvée. Créez-la dans Stock › Produits.</p>}
                        {matches.map(p => (
                          <button key={p.id} type="button" onMouseDown={() => addLine(p.id)} className="w-full text-left px-3 py-2 text-sm hover:bg-blue-50 flex items-center gap-2">
                            <span className="font-medium text-gray-900 truncate flex-1">{p.name}</span>
                            <span className="text-gray-400 text-xs shrink-0">
                              {p.sale_price != null ? `${formatNumber(p.sale_price)}` : ""}
                              {p.reference ? ` · ${p.reference}` : ""}
                            </span>
                          </button>
                        ))}
                      </div>
                    )
                  })()}
                </div>
              </div>
            )}

            {/* A2: stock per warehouse (internal, never printed) */}
            {isDraft && <StockAlert className="mx-4 my-3" devis={order.id} onAvailability={setAvail} action={order.status === "draft" ? "Ce devis ne pourra pas être confirmé" : undefined}
              lines={lines.filter(l => l.line_type !== "comment").map(l => ({ product_id: l.product_id ?? null, quantity: Math.max(Number(l.quantity) - Number(l.qty_delivered ?? 0), 0) }))} />}

            <div className="border-t border-gray-100 px-6 py-4 flex items-start justify-between gap-4">
              {/* Toggle TVA global */}
              <div className="flex items-center gap-2">
                <button
                  onClick={toggleTva}
                  disabled={!canEditUnlessInvoiced}
                  className={`w-9 h-5 rounded-full transition-colors relative cursor-pointer disabled:cursor-not-allowed disabled:opacity-60 ${tva ? "bg-blue-600" : "bg-gray-200"}`}
                >
                  <div className={`absolute top-0.5 w-4 h-4 rounded-full bg-white shadow transition-transform ${tva ? "translate-x-4" : "translate-x-0.5"}`} />
                </button>
                <span className="text-sm text-gray-600">TVA 18%</span>
              </div>

              <div className="w-64 space-y-2">
                <div className="flex justify-between text-sm text-gray-500">
                  <span>{t("totalHT")}</span>
                  <span className="font-semibold text-gray-900">{formatNumber(total)} {orderFields.currency}</span>
                </div>
                {tva && (
                  <>
                    {lines.some(l => l.tva_exempt) && (
                      <div className="flex justify-between text-xs text-amber-600">
                        <span>Base taxable</span>
                        <span>{formatNumber(totalTaxable)} {orderFields.currency}</span>
                      </div>
                    )}
                    <div className="flex justify-between text-sm text-gray-500">
                      <span>TVA 18%</span>
                      <span className="font-semibold text-gray-900">{formatNumber(tvaAmount)} {orderFields.currency}</span>
                    </div>
                    <div className="flex justify-between text-sm font-bold text-gray-900 border-t border-gray-200 pt-2">
                      <span>Total TTC</span>
                      <span>{formatNumber(totalTTC)} {orderFields.currency}</span>
                    </div>
                  </>
                )}
              </div>
            </div>
          </div>
        )}

        {activeTab === "other" && (
          <div className="p-6">
            <label className="block text-xs font-medium text-gray-500 uppercase tracking-wide mb-2">
              Informations supplémentaires
            </label>
            <textarea
              value={additionalInfo}
              onChange={e => setAdditionalInfo(e.target.value)}
              onBlur={e => { if (canEditUnlessInvoiced) saveAdditionalInfo(e.target.value) }}
              readOnly={!canEditUnlessInvoiced}
              rows={6}
              placeholder="Conditions générales, termes de livraison, remarques..."
              className="w-full text-sm text-gray-700 border border-gray-200 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500 resize-none"
            />
            <p className="text-xs text-gray-400 mt-1">
              {additionalInfoSaving ? "Sauvegarde..." : "Ce texte apparaîtra dans le PDF du devis."}
            </p>
          </div>
        )}

        {activeTab === "notes" && (
          <div className="p-6">
            <textarea
              value={notes}
              onChange={e => setNotes(e.target.value)}
              onBlur={e => { if (canEditUnlessInvoiced) saveNotes(e.target.value) }}
              readOnly={!canEditUnlessInvoiced}
              rows={6}
              placeholder={t("noNotes")}
              className="w-full text-sm text-gray-700 border border-gray-200 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500 resize-none"
            />
            <p className="text-xs text-gray-400 mt-1">
              {notesSaving ? "Sauvegarde..." : "Les notes sont sauvegardées automatiquement à la perte du focus."}
            </p>
          </div>
        )}
      </div>

      {/* Activité */}
      <div className="bg-white rounded-xl border border-gray-100 shadow-sm p-6 mt-6">
        <p className="text-xs font-medium text-gray-400 uppercase tracking-wide mb-4">Activité</p>
        <ActivityLog resource="devis" resourceId={order.id} />
      </div>

      {/* Modal annulation devis */}
      <Modal open={cancelModalOpen} onClose={() => setCancelModalOpen(false)} title="Annuler le devis ?">
        <div className="space-y-4">
          <p className="text-sm text-gray-600">
            Le devis <strong>{order.number}</strong> passera au statut <strong>Annulé</strong>. La marchandise réservée par ce devis redevient disponible. Un devis annulé reste consultable mais ne peut plus être modifié.
          </p>
          <div className="flex justify-end gap-3 pt-2">
            <Button variant="secondary" onClick={() => setCancelModalOpen(false)}>Retour</Button>
            <Button variant="danger" onClick={cancel} disabled={loading}>
              {loading ? "Annulation…" : "Confirmer l'annulation"}
            </Button>
          </div>
        </div>
      </Modal>

      {/* Modal remise en brouillon devis */}
      <Modal open={resetToDraftModalOpen} onClose={() => setResetToDraftModalOpen(false)} title="Remettre en brouillon ?">
        <div className="space-y-4">
          {order.status === "invoiced" ? (
            <div className="rounded-lg bg-amber-50 border border-amber-200 px-4 py-3 text-sm text-amber-800">
              <strong>Attention :</strong> ce devis a déjà été facturé. Remettre en brouillon ne supprimera pas la facture associée.
            </div>
          ) : (
            <p className="text-sm text-gray-600">
              Le devis <strong>{order.number}</strong> repassera au statut <strong>Brouillon</strong> et sera à nouveau modifiable.
            </p>
          )}
          <div className="flex justify-end gap-3 pt-2">
            <Button variant="secondary" onClick={() => setResetToDraftModalOpen(false)}>Retour</Button>
            <Button onClick={resetToDraft} disabled={loading}>
              {loading ? "En cours…" : "Remettre en brouillon"}
            </Button>
          </div>
        </div>
      </Modal>

      {/* Zone d'impression */}
      <div className="print-root hidden print:block">
        <DocumentLayout
          type="devis"
          number={order.number}
          date={order.created_at}
          validUntil={order.valid_until ?? undefined}
          settings={docSettings}
          recipientName={order.account?.name ?? "—"}
          recipientCountry={order.account?.country ?? undefined}
          lines={order.lines}
          notes={notes || undefined}
          currency={orderFields.currency}
          locale={locale}
        />
      </div>
    </div>
  )
}

function Field({ label, value, mono = false }: { label: string; value?: string | null; mono?: boolean }) {
  return (
    <div>
      <p className="text-xs font-medium text-gray-400 uppercase tracking-wide mb-0.5">{label}</p>
      <p className={`text-sm font-semibold text-gray-900 ${mono ? "font-mono" : ""}`}>{value ?? "—"}</p>
    </div>
  )
}
