"use client"

import { allows } from "@/lib/permissions"
import { useState, useEffect, useRef } from "react"
import { useRouter } from "next/navigation"
import { Plus, Send, Printer, CheckCircle, ArrowLeft, Truck, RotateCcw, X, TrendingDown } from "lucide-react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { Button } from "@/components/ui/Button"
import { Input } from "@/components/ui/Input"
import { Select } from "@/components/ui/Select"
import { Modal } from "@/components/ui/Modal"
import { createClient } from "@/lib/supabase/client"
import { formatDate, formatCurrency, formatNumber } from "@/lib/utils"
import DocumentLayout from "@/components/print/DocumentLayout"
import ActivityLog from "@/components/ActivityLog"
import ShareButton from "@/components/ShareButton"
import { ProductPickerDialog, type CatalogProduct } from "@/components/sales/ProductPicker"
import StockAlert from "@/components/sales/StockAlert"
import DoublonDialog, { type Similar } from "@/components/stock/DoublonDialog"
import { formatRate, ageInDays, rateOrigin, DOC_RATES_STALE_DAYS, rateToInput, roundAmount } from "@/lib/document-rates-shared"

interface Line {
  id: string
  product_id: string | null
  description: string
  quantity: number
  unit_price: number
  discount: number
  tva_rate?: number | null
  // "comment": text only (no product, quantity, price, VAT nor amount); "product" (default): sales line
  line_type?: string | null
  print_on_pdf?: boolean | null
  // Comment only: printed on delivery notes made from this invoice (default false)
  print_on_delivery?: boolean | null
}

const isComment = (l: { line_type?: string | null }) => l.line_type === "comment"

interface Payment {
  id: string
  amount: number
  currency: string
  method: string
  reference: string | null
  notes: string | null
  paid_at: string
  exchange_rate?: number | null
  amount_in_invoice_currency?: number | null
}

interface TreasuryAccount { id: string; name: string; type: string; currency: string }
interface Warehouse { id: string; name: string; city: string | null }
interface DeliveryNote { id: string; number: string; status: string; delivery_date: string | null }

interface Invoice {
  id: string
  number: string
  status: string
  currency: string
  issue_date: string
  due_date: string | null
  notes: string | null
  internal_notes?: string | null
  total_ht: number
  total_ttc: number
  total_paid: number
  balance: number
  account_id: string | null
  account: { name: string; country: string | null } | null
  salesperson?: { full_name: string } | null
  lines: Line[]
  payments: Payment[]
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
interface Props { invoice: Invoice; locale: string; treasuryAccounts: TreasuryAccount[]; warehouses: Warehouse[]; deliveryNotes: DeliveryNote[]; docSettings?: Record<string, any>; perms: string[]; delivery?: Delivery }

/** A1: delivery state of the invoice and, per goods line, quantities delivered / remaining (all confirmed notes) */
export interface Delivery {
  state: "non_livree" | "partielle" | "livree" | "sans_marchandise" | "avoir" | "annulee" | "annulee_par_avoir" | "brouillon"
  remaining: number
  draftNotes: number
  lines: Record<string, { delivered: number; remaining: number }>
}

const DELIVERY_LABEL: Record<Delivery["state"], { label: string; color: string }> = {
  non_livree: { label: "Non livrée", color: "bg-red-100 text-red-700" },
  partielle: { label: "Partiellement livrée", color: "bg-amber-100 text-amber-700" },
  livree: { label: "Livrée", color: "bg-emerald-100 text-emerald-700" },
  sans_marchandise: { label: "Sans marchandise à livrer", color: "bg-gray-100 text-gray-500" },
  avoir: { label: "Avoir", color: "bg-gray-100 text-gray-500" },
  annulee: { label: "Annulée", color: "bg-gray-100 text-gray-500" },
  annulee_par_avoir: { label: "Annulée par avoir", color: "bg-gray-100 text-gray-600" },
  brouillon: { label: "Brouillon", color: "bg-gray-100 text-gray-500" },
}

const statusColor: Record<string, string> = {
  draft: "bg-gray-100 text-gray-600",
  sent: "bg-amber-100 text-amber-700",
  partial: "bg-blue-100 text-blue-700",
  paid: "bg-emerald-100 text-emerald-700",
  cancelled: "bg-red-100 text-red-600",
}

export default function FactureDetailClient({ invoice: initial, locale, treasuryAccounts, warehouses, deliveryNotes: initialDNs, docSettings = {}, perms, delivery }: Props) {
  const router = useRouter()
  const t = useTranslations("factures")
  const [invoice, setInvoice] = useState(initial)
  const [deliveryNotes, setDeliveryNotes] = useState(initialDNs)
  const [modalOpen, setModalOpen] = useState(false)
  const [confirmModalOpen, setConfirmModalOpen] = useState(false)
  const [creditNoteModalOpen, setCreditNoteModalOpen] = useState(false)
  const [creditNoteReason, setCreditNoteReason] = useState("")
  const [creditNoteKind, setCreditNoteKind] = useState<"commercial" | "annulation" | "retour">("commercial")
  const [creatingBL, setCreatingBL] = useState(false)
  const [creatingCreditNote, setCreatingCreditNote] = useState(false)
  const [saving, setSaving] = useState(false)
  const [dup, setDup] = useState<{ status: string; message: string; similaires: Similar[] } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [rev, setRev] = useState(0)
  const [notes, setNotes] = useState(initial.notes ?? "")
  const [notesSaving, setNotesSaving] = useState(false)
  const [notesMessage, setNotesMessage] = useState<{ ok: boolean; text: string } | null>(null)
  const [internalNotes, setInternalNotes] = useState(initial.internal_notes ?? "")
  const [internalNotesSaving, setInternalNotesSaving] = useState(false)
  const [internalNotesMessage, setInternalNotesMessage] = useState<{ ok: boolean; text: string } | null>(null)
  const [cancelModalOpen, setCancelModalOpen] = useState(false)
  const [resetToDraftModalOpen, setResetToDraftModalOpen] = useState(false)
  const [paymentForm, setPaymentForm] = useState({
    amount: String(Math.max(invoice.balance, 0).toFixed(2)),
    currency: invoice.currency,
    method: "bank" as string,
    treasury_account_id: treasuryAccounts[0]?.id ?? "",
    reference: "",
    notes: "",
    paid_at: new Date().toISOString().split("T")[0],
  })
  const [exchangeRate, setExchangeRate] = useState<number | null>(null)
  // date and origin of the reference rate (D-08)
  const [rateInfo, setRateInfo] = useState<{ date: string; notes: string | null } | null>(null)
  const [loadingRate, setLoadingRate] = useState(false)
  // D-11: rate actually applied (bank or contractual), pre-filled with the reference rate and editable
  const [rateInput, setRateInput] = useState("")
  const [globalDiscount, setGlobalDiscount] = useState("")
  const [applyingDiscount, setApplyingDiscount] = useState(false)
  // Catalogue picker: "new" adds a line, a line id attaches that free line to a product (R1)
  const [pickerTarget, setPickerTarget] = useState<"new" | string | null>(null)
  const [lineError, setLineError] = useState<string | null>(null)
  // Comment being typed before it is added (null: no comment form open)
  const [newComment, setNewComment] = useState<string | null>(null)
  const [newCommentPrint, setNewCommentPrint] = useState(true)
  const [newCommentPrintDelivery, setNewCommentPrintDelivery] = useState(false)
  const [addingComment, setAddingComment] = useState(false)

  // Fetch exchange rate whenever payment currency differs from invoice currency
  useEffect(() => {
    const payCurrency = paymentForm.currency
    const invCurrency = invoice.currency
    if (payCurrency === invCurrency) { setExchangeRate(null); setRateInput(""); return }
    setLoadingRate(true)
    fetch(`/api/exchange-rates?from=${payCurrency}&to=${invCurrency}`)
      .then(r => r.json())
      .then(json => { setExchangeRate(json.rate ?? null); setRateInput(json.rate ? rateToInput(json.rate) : ""); setRateInfo(json.effective_date ? { date: json.effective_date, notes: json.notes ?? null } : null) })
      .catch(() => { setExchangeRate(null); setRateInput(""); setRateInfo(null) })
      .finally(() => setLoadingRate(false))
  }, [paymentForm.currency, invoice.currency])

  const statusLabel: Record<string, string> = {
    draft: t("statusDraft"), sent: t("statusSent"), partial: t("statusPartial"), paid: t("statusPaid"), cancelled: t("statusCancelled"),
  }
  const methodLabel: Record<string, string> = {
    cash: t("methodCash"), bank: t("methodBank"), mobile: t("methodMobile"), cheque: t("methodCheque"), other: t("methodOther"),
    exchange_loss: "Perte sur change",
  }

  function lineTotal(l: Line) {
    if (isComment(l)) return 0
    return l.quantity * l.unit_price * (1 - l.discount / 100)
  }

  const totalHT = invoice.lines.reduce((s, l) => s + lineTotal(l), 0)
  const totalTVA = invoice.lines.reduce((s, l) => {
    const rate = l.tva_rate ?? 0
    return s + (rate > 0 ? lineTotal(l) * rate / 100 : 0)
  }, 0)
  const totalTTC = totalHT + totalTVA
  // A negative line (e.g. "Remise commerciale") lowers the VAT: test the lines, not only the VAT total
  const hasTva = invoice.lines.some(l => (l.tva_rate ?? 0) > 0 && lineTotal(l) !== 0)
  const balance = totalTTC - invoice.total_paid

  const isPaid = invoice.status === "paid"
  const isCancelled = invoice.status === "cancelled"
  const isDraft = invoice.status === "draft"
  const hasDeliveredBL = deliveryNotes.some(dn => dn.status === "delivered")
  // Emitted invoices are locked for every role (D1, Q2): only a draft can be edited, emitted or voided
  const canEdit = isDraft && !hasDeliveredBL && allows(perms, "factures.modifier_brouillon")
  const canPay = allows(perms, "paiements_clients.enregistrer")
  // Notes go through PATCH /api/factures/[id], allowed with any of these keys (API_RULES)
  const canEditNotes = allows(perms, ["factures.modifier_brouillon", "factures.emettre", "factures.annuler_brouillon"])
  // E2: "notes" is printed on the invoice, so it is frozen once the invoice is emitted
  const canEditPrintedNotes = isDraft && canEditNotes
  // E2: internal notes are never printed, editable at any status
  const canEditInternalNotes = canEditNotes
  const [duplicating, setDuplicating] = useState(false)

  async function duplicateInvoice() {
    setDuplicating(true)
    const res = await fetch(`/api/invoices/${invoice.id}/duplicate`, { method: "POST" })
    if (res.ok) {
      const { id } = await res.json()
      router.push(`/${locale}/ventes/factures/${id}`)
    } else {
      setError("Erreur lors de la duplication")
    }
    setDuplicating(false)
  }

  const [editingDates, setEditingDates] = useState(false)
  const [dateForm, setDateForm] = useState({
    issue_date: invoice.issue_date?.split("T")[0] ?? "",
    due_date: invoice.due_date?.split("T")[0] ?? "",
  })
  const [savingDates, setSavingDates] = useState(false)

  const [editingAccount, setEditingAccount] = useState(false)
  const [accountSearch, setAccountSearch] = useState("")
  const [accounts, setAccounts] = useState<{ id: string; name: string }[]>([])
  const [savingAccount, setSavingAccount] = useState(false)
  const [creatingAccount, setCreatingAccount] = useState(false)
  const [newAccountName, setNewAccountName] = useState("")
  const [savingNewAccount, setSavingNewAccount] = useState(false)

  async function searchAccounts(q: string) {
    const res = await fetch(`/api/accounts?q=${encodeURIComponent(q)}`)
    if (res.ok) {
      const json = await res.json()
      setAccounts((json.data ?? json) as { id: string; name: string }[])
    }
  }

  async function createAndSelectAccount() {
    if (!newAccountName.trim()) return
    setSavingNewAccount(true)
    const res = await fetch("/api/accounts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: newAccountName.trim() }),
    })
    if (res.ok) {
      const data = await res.json()
      await saveAccount(data.id, data.name)
      setCreatingAccount(false)
      setNewAccountName("")
    }
    setSavingNewAccount(false)
  }

  async function saveAccount(accountId: string, accountName: string) {
    setSavingAccount(true)
    const res = await fetch(`/api/invoices/${invoice.id}/account`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ account_id: accountId }),
    })
    if (res.ok) {
      setInvoice(prev => ({ ...prev, account: { name: accountName, country: prev.account?.country ?? null } }))
      setEditingAccount(false)
      setAccountSearch("")
      setAccounts([])
    }
    setSavingAccount(false)
  }

  // PATCH /api/factures/[id] with a single field; returns the server error message on failure
  async function patchInvoiceField(body: Record<string, unknown>): Promise<string | null> {
    try {
      const res = await fetch(`/api/factures/${invoice.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      })
      if (!res.ok) {
        const json = await res.json().catch(() => ({}))
        return json.error ?? `Erreur lors de l'enregistrement (${res.status})`
      }
      return null
    } catch {
      return "Erreur réseau lors de l'enregistrement"
    }
  }

  async function saveNotes(value: string) {
    if (!canEditPrintedNotes) return
    setNotesSaving(true)
    setNotesMessage(null)
    const err = await patchInvoiceField({ notes: value || null })
    setNotesMessage(err ? { ok: false, text: err } : { ok: true, text: "Mentions enregistrées." })
    setNotesSaving(false)
  }

  async function saveInternalNotes(value: string) {
    if (!canEditInternalNotes) return
    setInternalNotesSaving(true)
    setInternalNotesMessage(null)
    const err = await patchInvoiceField({ internal_notes: value || null })
    setInternalNotesMessage(err ? { ok: false, text: err } : { ok: true, text: "Notes internes enregistrées." })
    setInternalNotesSaving(false)
  }

  async function saveDates() {
    setSavingDates(true)
    const res = await fetch(`/api/invoices/${invoice.id}/dates`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(dateForm),
    })
    if (res.ok) {
      setInvoice(prev => ({ ...prev, issue_date: dateForm.issue_date, due_date: dateForm.due_date || null }))
      setEditingDates(false)
    }
    setSavingDates(false)
  }

  async function updateLine(lineId: string, field: keyof Line, value: string | number) {
    const numVal = ["quantity", "unit_price", "discount", "tva_rate"].includes(field as string)
      ? (typeof value === "number" ? value : parseFloat(value as string) || 0)
      : undefined
    const payload = numVal !== undefined ? { [field]: numVal } : { [field]: value }
    setError(null)
    const res = await fetch(`/api/invoices/${invoice.id}/lines/${lineId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    })
    if (!res.ok) {
      // the value refused is put back as recorded
      const json = await res.json().catch(() => ({}))
      setError(json.error ?? "Modification non enregistrée")
      setRev(r => r + 1)
      return
    }
    setInvoice(prev => ({
      ...prev,
      lines: prev.lines.map(l => l.id === lineId ? { ...l, ...payload } : l),
    }))
  }

  async function toggleLineTva(lineId: string, currentRate: number | null | undefined) {
    const newRate = (currentRate ?? 0) > 0 ? 0 : 18
    await updateLine(lineId, "tva_rate", newRate)
  }

  async function toggleAllTva() {
    const newRate = hasTva ? 0 : 18
    await fetch(`/api/invoices/${invoice.id}/tva`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ tva_rate: newRate }),
    })
    setInvoice(prev => ({
      ...prev,
      // Comment lines never carry VAT
      lines: prev.lines.map(l => isComment(l) ? l : { ...l, tva_rate: newRate }),
    }))
  }

  async function applyGlobalDiscount() {
    const pct = parseFloat(globalDiscount)
    if (isNaN(pct) || pct < 0 || pct > 100) return
    setApplyingDiscount(true)
    // Comment lines carry no discount
    await Promise.all(invoice.lines.filter(l => !isComment(l)).map(l =>
      fetch(`/api/invoices/${invoice.id}/lines/${l.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ discount: pct }),
      })
    ))
    setInvoice(prev => ({ ...prev, lines: prev.lines.map(l => isComment(l) ? l : { ...l, discount: pct }) }))
    setApplyingDiscount(false)
    setGlobalDiscount("")
  }

  async function deleteLine(lineId: string) {
    setError(null)
    const res = await fetch(`/api/invoices/${invoice.id}/lines/${lineId}`, { method: "DELETE" })
    if (!res.ok) { const json = await res.json().catch(() => ({})); setError(json.error ?? "Ligne non supprimée"); return }
    setInvoice(prev => ({ ...prev, lines: prev.lines.filter(l => l.id !== lineId) }))
  }

  // R1: a new line is always created from an active catalogue product (designation and price taken from it)
  async function addLine(p: CatalogProduct) {
    setLineError(null)
    const position = invoice.lines.length
    const defaultTvaRate = 0
    const res = await fetch(`/api/invoices/${invoice.id}/lines`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ product_id: p.id, quantity: 1, discount: 0, position, tva_rate: defaultTvaRate }),
    })
    const json = await res.json().catch(() => ({}))
    if (!res.ok) { setLineError(json.error ?? `Erreur lors de l'ajout de la ligne (${res.status})`); return }
    if (json.line) setInvoice(prev => ({ ...prev, lines: [...prev.lines, json.line as Line] }))
  }

  // Comment line: text only, no impact on totals, VAT or stock
  async function addComment() {
    const text = (newComment ?? "").trim()
    if (!text) { setLineError("Saisissez le texte du commentaire."); return }
    setLineError(null)
    setAddingComment(true)
    try {
      const res = await fetch(`/api/invoices/${invoice.id}/lines`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ line_type: "comment", description: text, print_on_pdf: newCommentPrint, print_on_delivery: newCommentPrintDelivery, position: invoice.lines.length }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) { setLineError(json.error ?? `Erreur lors de l'ajout du commentaire (${res.status})`); return }
      if (json.line) setInvoice(prev => ({ ...prev, lines: [...prev.lines, { ...json.line, line_type: "comment" } as Line] }))
      setNewComment(null)
      setNewCommentPrint(true)
      setNewCommentPrintDelivery(false)
    } finally {
      setAddingComment(false)
    }
  }

  async function saveCommentText(lineId: string, value: string, previous: string) {
    if (!value.trim()) { setLineError("Un commentaire ne peut pas être vide : supprimez la ligne si elle n'est plus utile."); return false }
    if (value === previous) return true
    setLineError(null)
    const res = await fetch(`/api/invoices/${invoice.id}/lines/${lineId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ description: value }),
    })
    if (!res.ok) {
      const json = await res.json().catch(() => ({}))
      setLineError(json.error ?? `Erreur lors de l'enregistrement du commentaire (${res.status})`)
      return false
    }
    setInvoice(prev => ({ ...prev, lines: prev.lines.map(l => l.id === lineId ? { ...l, description: value } : l) }))
    return true
  }

  async function togglePrintOnPdf(lineId: string, value: boolean) {
    setLineError(null)
    setInvoice(prev => ({ ...prev, lines: prev.lines.map(l => l.id === lineId ? { ...l, print_on_pdf: value } : l) }))
    const res = await fetch(`/api/invoices/${invoice.id}/lines/${lineId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ print_on_pdf: value }),
    })
    if (!res.ok) {
      const json = await res.json().catch(() => ({}))
      setLineError(json.error ?? `Erreur lors de l'enregistrement (${res.status})`)
      setInvoice(prev => ({ ...prev, lines: prev.lines.map(l => l.id === lineId ? { ...l, print_on_pdf: !value } : l) }))
    }
  }

  async function togglePrintOnDelivery(lineId: string, value: boolean) {
    setLineError(null)
    setInvoice(prev => ({ ...prev, lines: prev.lines.map(l => l.id === lineId ? { ...l, print_on_delivery: value } : l) }))
    const res = await fetch(`/api/invoices/${invoice.id}/lines/${lineId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ print_on_delivery: value }),
    })
    if (!res.ok) {
      const json = await res.json().catch(() => ({}))
      setLineError(json.error ?? `Erreur lors de l'enregistrement (${res.status})`)
      setInvoice(prev => ({ ...prev, lines: prev.lines.map(l => l.id === lineId ? { ...l, print_on_delivery: !value } : l) }))
    }
  }

  // Attaches an old free line (no product) of a draft invoice to a catalogue product; description and price are kept
  async function attachProduct(lineId: string, p: CatalogProduct) {
    setLineError(null)
    const res = await fetch(`/api/invoices/${invoice.id}/lines/${lineId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ product_id: p.id }),
    })
    if (!res.ok) {
      const json = await res.json().catch(() => ({}))
      setLineError(json.error ?? `Erreur lors du rattachement (${res.status})`)
      return
    }
    setInvoice(prev => ({ ...prev, lines: prev.lines.map(l => l.id === lineId ? { ...l, product_id: p.id } : l) }))
  }

  // Old free lines (sales lines without product); comment lines are not free lines
  const freeLines = invoice.lines.filter(l => !l.product_id && !isComment(l))
  // Credit notes ("AVR-…") are exempt from the catalogue rule
  const isCreditNote = invoice.number?.startsWith("AVR-") ?? false

  async function updateStatus(status: string) {
    setSaving(true)
    setError(null)
    const res = await fetch(`/api/invoices/${invoice.id}/status`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status }),
    })
    if (!res.ok) {
      const json = await res.json()
      // AR-11 : doublon possible → seconde validation par un Admin, puis nouvel essai
      if (json.code === "doublon") setDup({ status, message: json.error, similaires: json.similaires ?? [] })
      else setError(json.error ?? t("serverError"))
      setSaving(false)
      return
    }
    setInvoice(prev => ({ ...prev, status }))
    setConfirmModalOpen(false)
    setSaving(false)
    // delivery state, quantities to deliver and notes are computed by the server
    router.refresh()
  }

  async function confirmAndSend() { await updateStatus("sent") }

  // « Valider » on a new invoice: the draft is saved, then emitted HERE. A refusal or a possible duplicate is therefore
  // handled on this one draft, and trying again never creates a second one. The request comes from this browser tab only.
  const emitted = useRef(false)
  useEffect(() => {
    const key = `emettre:${initial.id}`
    if (emitted.current || sessionStorage.getItem(key) !== "1") return
    emitted.current = true
    sessionStorage.removeItem(key)
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (initial.status === "draft") updateStatus("sent")
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  async function resetToDraft() {
    setResetToDraftModalOpen(false)
    await updateStatus("draft")
  }

  async function cancelInvoice() {
    setCancelModalOpen(false)
    await updateStatus("cancelled")
  }

  const hasStockLines = invoice.lines.some(l => l.product_id)

  // A1 « Livrer »: the server reuses the draft delivery note of this invoice, or creates one with what remains to deliver
  async function createDeliveryNote() {
    if (creatingBL) return
    setCreatingBL(true)
    setError(null)
    try {
      const res = await fetch(`/api/factures/${invoice.id}/create-delivery-note`, { method: "POST" })
      const json = await res.json()
      if (!res.ok) {
        const msg = json.error ?? "Erreur lors de la création du bon de livraison"
        setError(msg)
        setCreatingBL(false)
        return
      }
      router.push(`/${locale}/ventes/bons-livraison/${json.deliveryNoteId}`)
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Erreur inattendue"
      setError(msg)
      setCreatingBL(false)
    }
  }

  async function savePayment() {
    const amount = parseFloat(paymentForm.amount)
    if (!amount || amount <= 0) { setError(t("invalidAmount")); return }

    const isCrossCurrency = paymentForm.currency !== invoice.currency
    // D-11: the rate entered (bank / contractual) wins over the reference rate; it is stored with the payment
    const appliedRate = parseFloat(rateInput) > 0 ? parseFloat(rateInput) : exchangeRate
    if (isCrossCurrency && !appliedRate) {
      setError("Saisissez le taux de change appliqué (aucun taux de référence pour cette paire de devises).")
      return
    }

    // amount credited on the invoice, rounded to the decimals of the invoice currency (the server recomputes it)
    const amountInInvoiceCurrency = isCrossCurrency && appliedRate
      ? roundAmount(amount * appliedRate, invoice.currency)
      : null

    setSaving(true)
    setError(null)

    const supabase = createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) { setError(t("notAuthenticated")); setSaving(false); return }

    const res = await fetch(`/api/invoices/${invoice.id}/payments`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        amount,
        currency: paymentForm.currency,
        exchange_rate: isCrossCurrency ? appliedRate : null,
        amount_in_invoice_currency: amountInInvoiceCurrency,
        method: paymentForm.method,
        treasury_account_id: paymentForm.treasury_account_id || null,
        reference: paymentForm.reference || null,
        notes: paymentForm.notes || null,
        paid_at: paymentForm.paid_at,
        user_id: user.id,
      }),
    })

    const json = await res.json()
    if (!res.ok || !json.payment) { setError(json.error ?? t("serverError")); setSaving(false); return }

    // Balance uses converted amount when currencies differ
    const effectiveAmount = amountInInvoiceCurrency ?? amount
    const newTotalPaid = invoice.total_paid + effectiveAmount
    const newBalance = totalTTC - newTotalPaid
    const newStatus = newBalance <= 0 ? "paid" : newTotalPaid > 0 ? "partial" : "sent"

    setInvoice(prev => ({
      ...prev,
      total_paid: newTotalPaid,
      balance: newBalance,
      status: newStatus,
      payments: [json.payment, ...prev.payments],
    }))
    setModalOpen(false)
    setPaymentForm(f => ({ ...f, amount: String(Math.max(newBalance, 0).toFixed(2)) }))
    setSaving(false)
  }

  async function createCreditNote() {
    setCreatingCreditNote(true)
    setError(null)
    const res = await fetch(`/api/invoices/${invoice.id}/credit-note`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reason: creditNoteReason || null, kind: creditNoteKind }),
    })
    const json = await res.json()
    setCreatingCreditNote(false)
    if (!res.ok) { setError(json.error ?? "Erreur"); return }
    setCreditNoteModalOpen(false)
    router.push(`/${locale}/ventes/factures/${json.id}`)
  }

  const hasCrossCurrencyPayments = invoice.payments.some(p => p.currency !== invoice.currency)
  const canRecordFxLoss = !isPaid && !isCancelled && invoice.status !== "draft" && balance > 0.005 && hasCrossCurrencyPayments

  async function saveFxLoss() {
    if (!canRecordFxLoss) return
    const balanceStr = formatCurrency(balance, invoice.currency as "USD" | "GNF" | "EUR")
    if (!window.confirm(`Enregistrer une perte sur change de ${balanceStr} pour solder la facture ?`)) return

    setSaving(true)
    setError(null)
    const supabase = createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) { setError(t("notAuthenticated")); setSaving(false); return }

    const res = await fetch(`/api/invoices/${invoice.id}/payments`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        amount: balance,
        currency: invoice.currency,
        exchange_rate: null,
        amount_in_invoice_currency: null,
        method: "exchange_loss",
        treasury_account_id: null,
        reference: `Perte sur change — ${invoice.number}`,
        notes: "Solde résiduel passé en perte de change",
        paid_at: new Date().toISOString().split("T")[0],
        user_id: user.id,
      }),
    })

    const json = await res.json()
    if (!res.ok || !json.payment) { setError(json.error ?? t("serverError")); setSaving(false); return }

    setInvoice(prev => ({
      ...prev,
      total_paid: totalTTC,
      balance: 0,
      status: "paid",
      payments: [json.payment, ...prev.payments],
    }))
    setSaving(false)
  }

  async function deletePayment(paymentId: string, amount: number, amountInInvoiceCurrency?: number | null) {
    if (!window.confirm(`Annuler ce paiement de ${formatCurrency(amount, invoice.currency as "USD" | "GNF" | "EUR")} ?`)) return
    const res = await fetch(`/api/invoices/${invoice.id}/payments/${paymentId}`, { method: "DELETE" })
    const json = await res.json()
    if (!res.ok) { alert(json.error ?? "Erreur"); return }
    // Totals and treasury are recomputed by the database: reload the invoice
    window.location.reload(); return
    const newTotalPaid = json.totalPaid
    const newBalance = totalTTC - newTotalPaid
    setInvoice(prev => ({
      ...prev,
      total_paid: newTotalPaid,
      balance: newBalance,
      status: json.newStatus,
      payments: prev.payments.filter(p => p.id !== paymentId),
    }))
    setPaymentForm(f => ({ ...f, amount: String(Math.max(newBalance, 0).toFixed(2)) }))
  }

  const progressPct = totalTTC > 0
    ? Math.min(100, (invoice.total_paid / totalTTC) * 100)
    : 0

  // Stepper Odoo-style
  const STEPS = [
    { key: "draft", label: t("stepDraft") },
    { key: "sent", label: t("stepAccounted") },
    { key: "partial", label: t("stepPartiallySettled") },
    { key: "paid", label: t("stepPaid") },
  ]
  function getStepIndex(s: string) {
    if (s === "draft") return 0
    if (s === "sent") return 1
    if (s === "partial") return 2
    if (s === "paid") return 3
    return -1
  }
  const stepIndex = getStepIndex(invoice.status)

  return (
    <div className="max-w-4xl mx-auto">
      {dup && <DoublonDialog kind="facture" docId={invoice.id} message={dup.message} similaires={dup.similaires} onClose={() => setDup(null)}
        onApproved={() => { const s = dup.status; setDup(null); updateStatus(s) }} />}
      <Link href={`/${locale}/ventes/factures`} className="inline-flex items-center gap-1.5 text-sm text-gray-500 hover:text-gray-800 mb-4 transition-colors">
        <ArrowLeft className="w-4 h-4" /> {t("backToInvoices")}
      </Link>

      {/* Barre d'actions style Odoo */}
      <div className="bg-white rounded-xl border border-gray-100 shadow-sm px-4 py-3 mb-4 flex flex-wrap items-center justify-between gap-3">
        {/* Boutons gauche */}
        <div className="flex flex-wrap items-center gap-2">
          {allows(perms, "factures.creer") && (
            <Button variant="secondary" onClick={duplicateInvoice} disabled={duplicating}>
              <Plus className="w-4 h-4" /> {duplicating ? "Duplication..." : "Dupliquer"}
            </Button>
          )}
          {isDraft && allows(perms, "factures.annuler_brouillon") && (
            <Button variant="danger" onClick={() => setCancelModalOpen(true)} disabled={saving}>
              <X className="w-4 h-4" /> {t("cancel")}
            </Button>
          )}
          {invoice.status === "draft" && allows(perms, "factures.emettre") && (
            <Button onClick={() => setConfirmModalOpen(true)} disabled={saving}>
              <Send className="w-4 h-4" /> {t("confirmAndSend")}
            </Button>
          )}
          {!isPaid && !isCancelled && invoice.status !== "draft" && canPay && (
            <Button onClick={() => setModalOpen(true)}>
              <Plus className="w-4 h-4" /> {t("registerPayment")}
            </Button>
          )}
          {canRecordFxLoss && canPay && (
            <button
              onClick={saveFxLoss}
              disabled={saving}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-sm font-medium rounded-lg bg-amber-50 text-amber-700 border border-amber-200 hover:bg-amber-100 disabled:opacity-50 transition-colors"
            >
              <TrendingDown className="w-4 h-4" /> Perte sur change
            </button>
          )}
          {["sent", "partial", "paid"].includes(invoice.status) && allows(perms, "factures.avoir") && (
            <Button variant="secondary" onClick={() => setCreditNoteModalOpen(true)}>
              Créer un avoir
            </Button>
          )}
          {isPaid && (
            <div className="flex items-center gap-2 text-emerald-600 font-medium text-sm px-3 py-2 bg-emerald-50 rounded-lg border border-emerald-200">
              <CheckCircle className="w-4 h-4" /> {t("settled")}
            </div>
          )}
        </div>

        {/* Stepper droite */}
        {isCancelled ? (
          <span className="text-xs px-3 py-1.5 rounded-full font-semibold bg-red-100 text-red-700 border border-red-200">
            {t("statusCancelled")}
          </span>
        ) : (
          <div className="flex items-center gap-1 overflow-x-auto">
            {STEPS.map((step, i) => {
              const isActive = i === stepIndex
              const isDone = i < stepIndex
              return (
                <div key={step.key} className="flex items-center">
                  <div className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold transition-colors ${
                    isActive
                      ? "bg-blue-600 text-white"
                      : isDone
                      ? "bg-gray-200 text-gray-600"
                      : "bg-gray-100 text-gray-400"
                  }`}>
                    {isDone && <span>✓</span>}
                    {step.label}
                  </div>
                  {i < STEPS.length - 1 && (
                    <div className={`w-4 h-px mx-0.5 ${i < stepIndex ? "bg-gray-400" : "bg-gray-200"}`} />
                  )}
                </div>
              )
            })}
          </div>
        )}
      </div>

      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
        <div>
          <h1 className="text-xl md:text-2xl font-bold text-gray-900 font-mono mb-0.5">{invoice.number}</h1>
          {invoice.status !== "draft" && !isCancelled && delivery && (
            <span className={`inline-block mb-1 text-xs px-2 py-0.5 rounded-full font-medium ${DELIVERY_LABEL[delivery.state]?.color ?? "bg-gray-100 text-gray-500"}`} data-testid="delivery-state">
              {DELIVERY_LABEL[delivery.state]?.label ?? delivery.state}{delivery.state === "partielle" ? ` — reste ${formatNumber(delivery.remaining)}` : ""}
            </span>
          )}
          {editingAccount ? (
            <div className="relative mt-1">
              <input
                autoFocus
                type="text"
                value={accountSearch}
                onChange={e => { setAccountSearch(e.target.value); searchAccounts(e.target.value) }}
                placeholder="Rechercher un client..."
                className="w-64 text-sm border border-blue-300 rounded-lg px-3 py-1.5 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
              {(accounts.length > 0 || accountSearch.length > 0) && (
                <div className="absolute z-50 mt-1 w-64 bg-white border border-gray-200 rounded-lg shadow-lg max-h-56 overflow-y-auto">
                  {accounts.map(a => (
                    <button
                      key={a.id}
                      onClick={() => saveAccount(a.id, a.name)}
                      disabled={savingAccount}
                      className="w-full text-left px-3 py-2 text-sm hover:bg-blue-50 transition"
                    >
                      {a.name}
                    </button>
                  ))}
                  {creatingAccount ? (
                    <div className="px-3 py-2 border-t border-gray-100 flex gap-1">
                      <input
                        autoFocus
                        value={newAccountName}
                        onChange={e => setNewAccountName(e.target.value)}
                        onKeyDown={e => { if (e.key === "Enter") createAndSelectAccount(); if (e.key === "Escape") setCreatingAccount(false) }}
                        placeholder="Nom du client..."
                        className="flex-1 text-sm border border-gray-200 rounded px-2 py-1 focus:outline-none focus:ring-1 focus:ring-blue-400"
                      />
                      <button onClick={createAndSelectAccount} disabled={savingNewAccount} className="text-xs px-2 py-1 bg-blue-600 text-white rounded hover:bg-blue-700 disabled:opacity-50">
                        {savingNewAccount ? "…" : "✓"}
                      </button>
                    </div>
                  ) : allows(perms, "comptes.creer") && (
                    <button
                      onClick={() => setCreatingAccount(true)}
                      className="w-full text-left px-3 py-2 text-sm text-blue-600 hover:bg-blue-50 border-t border-gray-100 font-medium"
                    >
                      + Nouveau client
                    </button>
                  )}
                </div>
              )}
              <button onClick={() => { setEditingAccount(false); setAccountSearch(""); setCreatingAccount(false); setNewAccountName("") }} className="ml-2 text-xs text-gray-400 hover:text-gray-600">Annuler</button>
            </div>
          ) : (
            <button
              disabled={isCancelled}
              onClick={() => { if (canEdit) { setEditingAccount(true); searchAccounts("") } }}
              className={`text-sm text-left ${!canEdit ? "text-gray-500 cursor-default" : "text-gray-500 hover:text-blue-600 hover:underline cursor-pointer"} group`}
            >
              {invoice.account?.name ?? "—"}
              {canEdit && <span className="ml-1 opacity-0 group-hover:opacity-100 text-blue-400 text-xs">✎</span>}
            </button>
          )}
          {invoice.salesperson?.full_name && (
            <p className="text-xs text-gray-400 mt-0.5">Vendeur : <span className="text-gray-600">{invoice.salesperson.full_name}</span></p>
          )}
        </div>
        <div className="flex gap-2">
          <a href={`/${locale}/ventes/factures/${invoice.id}/pdf`} target="_blank" className="inline-flex items-center gap-2 px-3 py-2 text-sm rounded-lg border border-gray-200 text-gray-600 hover:bg-gray-50">
            <Printer className="w-4 h-4" /> {t("printPdf")}
          </a>
          <ShareButton
            documentId={invoice.id}
            number={invoice.number}
            clientName={invoice.account?.name}
            type="facture"
          />
          {!isCancelled && invoice.status !== "draft" && allows(perms, "livraisons.creer") && delivery && (delivery.draftNotes > 0 || ["non_livree", "partielle"].includes(delivery.state)) && (
            <Button variant="secondary" onClick={createDeliveryNote} disabled={creatingBL} data-testid="livrer">
              <Truck className="w-4 h-4" /> {creatingBL ? t("creating") : delivery.draftNotes > 0 ? "Reprendre le BL brouillon" : "Livrer"}
            </Button>
          )}
        </div>
      </div>

      {/* Erreur création BL */}
      {error && !modalOpen && !confirmModalOpen && !creditNoteModalOpen && (
        <div className="mb-4 p-3 bg-red-50 border border-red-200 rounded-xl text-sm text-red-700 flex items-center justify-between">
          <span>{error}</span>
          <button onClick={() => setError(null)} className="ml-4 text-red-400 hover:text-red-600">✕</button>
        </div>
      )}

      {/* Barre de progression paiement */}
      {invoice.status !== "draft" && (
        <div className="bg-white rounded-xl border border-gray-100 shadow-sm p-5 mb-6">
          <div className="flex justify-between text-sm mb-2">
            <span className="text-gray-500">{t("paymentProgress")}</span>
            <span className="font-medium text-gray-900">{progressPct.toFixed(0)}%</span>
          </div>
          <div className="h-2.5 bg-gray-100 rounded-full overflow-hidden mb-4">
            <div
              className={`h-full rounded-full transition-all ${isPaid ? "bg-emerald-500" : "bg-blue-500"}`}
              style={{ width: `${progressPct}%` }}
            />
          </div>
          <div className="grid grid-cols-3 gap-2 text-center">
            <div>
              <p className="text-xs text-gray-400 mb-0.5">Total TTC</p>
              <p className="font-bold text-gray-900">{formatCurrency(totalTTC, invoice.currency as "USD" | "GNF" | "EUR")}</p>
            </div>
            <div>
              <p className="text-xs text-gray-400 mb-0.5">{t("collected")}</p>
              <p className="font-bold text-emerald-600">{formatCurrency(invoice.total_paid, invoice.currency as "USD" | "GNF" | "EUR")}</p>
            </div>
            <div>
              <p className="text-xs text-gray-400 mb-0.5">{t("remaining")}</p>
              <p className={`font-bold ${balance > 0 ? "text-red-600" : "text-gray-400"}`}>
                {formatCurrency(Math.max(balance, 0), invoice.currency as "USD" | "GNF" | "EUR")}
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Info facture */}
      <div className="bg-white rounded-xl border border-gray-100 shadow-sm p-4 md:p-6 mb-6">
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-4 text-sm">
          {editingDates ? (
            <>
              <div>
                <p className="text-xs font-medium text-gray-400 uppercase tracking-wide mb-1">{t("issueDate")}</p>
                <input
                  type="date"
                  value={dateForm.issue_date}
                  onChange={e => setDateForm(f => ({ ...f, issue_date: e.target.value }))}
                  className="w-full px-2 py-1 text-sm border border-blue-400 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
              <div>
                <p className="text-xs font-medium text-gray-400 uppercase tracking-wide mb-1">{t("dueDate")}</p>
                <input
                  type="date"
                  value={dateForm.due_date}
                  onChange={e => setDateForm(f => ({ ...f, due_date: e.target.value }))}
                  className="w-full px-2 py-1 text-sm border border-blue-400 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
              <div className="flex items-end gap-2">
                <button
                  onClick={saveDates}
                  disabled={savingDates}
                  className="px-3 py-1.5 text-sm font-medium bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50 transition"
                >
                  {savingDates ? "…" : "Enregistrer"}
                </button>
                <button
                  onClick={() => { setEditingDates(false); setDateForm({ issue_date: invoice.issue_date?.split("T")[0] ?? "", due_date: invoice.due_date?.split("T")[0] ?? "" }) }}
                  className="px-3 py-1.5 text-sm text-gray-500 hover:text-gray-700 transition"
                >
                  Annuler
                </button>
              </div>
            </>
          ) : (
            <>
              <div
                className={`group ${canEdit ? "cursor-pointer" : ""}`}
                onClick={() => { if (canEdit) { setDateForm({ issue_date: invoice.issue_date?.split("T")[0] ?? "", due_date: invoice.due_date?.split("T")[0] ?? "" }); setEditingDates(true) } }}
              >
                <p className="text-xs font-medium text-gray-400 uppercase tracking-wide mb-1">{t("issueDate")}</p>
                <p className={`font-semibold text-gray-900 ${canEdit ? "group-hover:text-blue-600 transition" : ""}`}>
                  {formatDate(invoice.issue_date, locale)}
                  {canEdit && <span className="ml-1 text-xs text-gray-300 group-hover:text-blue-400">✎</span>}
                </p>
              </div>
              <div
                className={`group ${canEdit ? "cursor-pointer" : ""}`}
                onClick={() => { if (canEdit) { setDateForm({ issue_date: invoice.issue_date?.split("T")[0] ?? "", due_date: invoice.due_date?.split("T")[0] ?? "" }); setEditingDates(true) } }}
              >
                <p className="text-xs font-medium text-gray-400 uppercase tracking-wide mb-1">{t("dueDate")}</p>
                <p className={`font-semibold ${invoice.due_date && new Date(invoice.due_date) < new Date() && !isPaid ? "text-red-600" : "text-gray-900"} ${canEdit ? "group-hover:text-blue-600 transition" : ""}`}>
                  {invoice.due_date ? formatDate(invoice.due_date, locale) : "—"}
                  {canEdit && <span className="ml-1 text-xs text-gray-300 group-hover:text-blue-400">✎</span>}
                </p>
              </div>
              <div>
                <p className="text-xs font-medium text-gray-400 uppercase tracking-wide mb-1">{t("currency")}</p>
                <p className="font-semibold text-gray-900">{invoice.currency}</p>
              </div>
            </>
          )}
        </div>
      </div>

      {/* Lignes */}
      <div className="bg-white rounded-xl border border-gray-100 shadow-sm overflow-hidden mb-6">
        <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="bg-gray-50 border-b border-gray-100">
              <th className="text-left px-4 py-3 font-medium text-gray-600">{t("colDescription")}</th>
              <th className="text-right px-4 py-3 font-medium text-gray-600">{t("colQty")}</th>
              <th className="text-right px-4 py-3 font-medium text-gray-600 hidden sm:table-cell">{t("colUnitPrice")}</th>
              <th className="text-right px-4 py-3 font-medium text-gray-600 hidden sm:table-cell">{t("colDiscount")}</th>
              {canEdit && <th className="text-center px-2 py-3 font-medium text-gray-600 hidden sm:table-cell">TVA</th>}
              <th className="text-right px-4 py-3 font-medium text-gray-600">{t("colTotalHt")}</th>
              {canEdit && <th className="w-8" />}
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-50">
            {invoice.lines.map(l => isComment(l) ? (
              <tr key={`${l.id}-${rev}`} data-testid="ligne-note" className="group bg-gray-50">
                <td colSpan={canEdit ? 6 : 5} className="px-4 py-2">
                  <div className="flex items-start gap-3">
                    <span className="mt-0.5 shrink-0 text-[11px] px-1.5 py-0.5 rounded font-medium bg-gray-200 text-gray-600">Commentaire</span>
                    {canEdit ? (
                      <textarea
                        rows={1}
                        defaultValue={l.description}
                        onBlur={async e => {
                          const el = e.currentTarget
                          const ok = await saveCommentText(l.id, el.value, l.description)
                          if (!ok) el.value = l.description
                        }}
                        placeholder="Texte du commentaire…"
                        className="flex-1 text-sm italic text-gray-600 outline-none border-b border-dashed border-gray-300 focus:border-blue-400 bg-transparent resize-y py-0.5"
                      />
                    ) : (
                      <p className="flex-1 text-sm italic text-gray-600 whitespace-pre-line">{l.description}</p>
                    )}
                    {canEdit ? (
                      <div className="mt-0.5 shrink-0 flex flex-col gap-1">
                        <label className="flex items-center gap-1.5 text-xs text-gray-500 cursor-pointer select-none">
                          <input type="checkbox" checked={l.print_on_pdf !== false} onChange={e => togglePrintOnPdf(l.id, e.target.checked)} />
                          Imprimer sur la facture
                        </label>
                        <label className="flex items-center gap-1.5 text-xs text-gray-500 cursor-pointer select-none">
                          <input type="checkbox" checked={l.print_on_delivery === true} onChange={e => togglePrintOnDelivery(l.id, e.target.checked)} />
                          Imprimer sur le bon de livraison
                        </label>
                      </div>
                    ) : (
                      <div className="mt-0.5 shrink-0 flex flex-col gap-0.5 text-xs text-gray-400">
                        <span>{l.print_on_pdf !== false ? "Imprimé sur la facture" : "Non imprimé sur la facture"}</span>
                        <span>{l.print_on_delivery === true ? "Imprimé sur le bon de livraison" : "Non imprimé sur le bon de livraison"}</span>
                      </div>
                    )}
                  </div>
                </td>
                {canEdit && (
                  <td className="pr-2 py-2">
                    <button onClick={() => deleteLine(l.id)} title="Supprimer le commentaire" className="opacity-0 group-hover:opacity-100 text-gray-300 hover:text-red-400 transition">
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </td>
                )}
              </tr>
            ) : (
              <tr key={`${l.id}-${rev}`} className="group">
                <td className="px-4 py-2">
                  {canEdit ? (
                    <input
                      defaultValue={l.description}
                      onBlur={e => updateLine(l.id, "description", e.target.value)}
                      className="w-full font-medium text-gray-900 outline-none border-b border-transparent focus:border-blue-400 bg-transparent py-0.5"
                    />
                  ) : (
                    <span className="font-medium text-gray-900">{l.description}</span>
                  )}
                  {/* A1: delivered / remaining per goods line (emitted invoice) */}
                  {!isDraft && delivery?.lines[l.id] && (
                    <div className="mt-0.5 text-xs text-gray-500" data-testid="line-delivery">
                      Livré {formatNumber(delivery.lines[l.id].delivered)} · reste à livrer {formatNumber(delivery.lines[l.id].remaining)}
                    </div>
                  )}
                  {/* R1: an old free line of a draft must be attached to a catalogue product before emission */}
                  {!l.product_id && isDraft && !isCreditNote && (
                    <div className="flex items-center gap-2 mt-0.5 flex-wrap">
                      <span className="text-[11px] px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 font-medium">
                        Ligne libre — à rattacher à un produit
                      </span>
                      {canEdit && (
                        <button type="button" onClick={() => setPickerTarget(l.id)} className="text-xs text-blue-600 hover:text-blue-500 font-medium">
                          Rattacher à un produit
                        </button>
                      )}
                    </div>
                  )}
                </td>
                <td className="px-4 py-2 text-right">
                  {canEdit ? (
                    <input type="number" min="0" step="any" defaultValue={l.quantity}
                      onBlur={e => updateLine(l.id, "quantity", e.target.value)}
                      className="w-20 text-right text-gray-700 outline-none border-b border-transparent focus:border-blue-400 bg-transparent py-0.5"
                    />
                  ) : <span className="text-gray-700">{formatNumber(l.quantity)}</span>}
                </td>
                <td className="px-4 py-2 text-right hidden sm:table-cell">
                  {canEdit ? (
                    <input type="number" step="any" defaultValue={l.unit_price}
                      onBlur={e => updateLine(l.id, "unit_price", e.target.value)}
                      className="w-28 text-right text-gray-700 outline-none border-b border-transparent focus:border-blue-400 bg-transparent py-0.5"
                    />
                  ) : <span className="text-gray-700">{formatNumber(l.unit_price, 2)}</span>}
                </td>
                <td className="px-4 py-2 text-right hidden sm:table-cell">
                  {canEdit ? (
                    <input type="number" min="0" max="100" step="0.1" defaultValue={l.discount}
                      onBlur={e => updateLine(l.id, "discount", e.target.value)}
                      className="w-16 text-right text-gray-500 outline-none border-b border-transparent focus:border-blue-400 bg-transparent py-0.5"
                    />
                  ) : <span className="text-gray-500">{l.discount > 0 ? `${l.discount}%` : "—"}</span>}
                </td>
                {canEdit && (
                  <td className="px-2 py-2 text-center hidden sm:table-cell">
                    <button
                      onClick={() => toggleLineTva(l.id, l.tva_rate)}
                      title={(l.tva_rate ?? 0) > 0 ? "TVA 18% — cliquer pour exempter" : "Sans TVA — cliquer pour activer"}
                      className={`text-xs px-2 py-0.5 rounded-full font-semibold border transition-colors ${
                        (l.tva_rate ?? 0) > 0
                          ? "bg-blue-50 text-blue-700 border-blue-200 hover:bg-red-50 hover:text-red-600 hover:border-red-200"
                          : "bg-gray-100 text-gray-400 border-gray-200 hover:bg-blue-50 hover:text-blue-600 hover:border-blue-200"
                      }`}
                    >
                      {(l.tva_rate ?? 0) > 0 ? `${l.tva_rate}%` : "—"}
                    </button>
                  </td>
                )}
                <td className="px-4 py-2 text-right font-semibold text-gray-900">
                  {formatNumber(lineTotal(l), 2)}
                </td>
                {canEdit && (
                  <td className="pr-2 py-2">
                    <button onClick={() => deleteLine(l.id)} className="opacity-0 group-hover:opacity-100 text-gray-300 hover:text-red-400 transition">
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
        </div>
        {canEdit && (
          <div className="px-4 py-2 border-t border-gray-50 flex items-center justify-between gap-3 flex-wrap">
            <div className="flex items-center gap-3">
              <button onClick={() => setPickerTarget("new")} className="text-sm text-blue-600 hover:text-blue-500 font-medium transition-colors">
                + Ajouter une ligne
              </button>
              <button
                onClick={() => setNewComment(c => c ?? "")}
                disabled={newComment !== null}
                className="text-sm text-blue-600 hover:text-blue-500 font-medium transition-colors disabled:opacity-50"
              >
                + Ajouter un commentaire
              </button>
              <span className="text-gray-200">|</span>
              <div className="flex items-center gap-1.5">
                <span className="text-xs text-gray-500">Remise globale</span>
                <input
                  type="number" min="0" max="100" step="0.1"
                  value={globalDiscount}
                  onChange={e => setGlobalDiscount(e.target.value)}
                  placeholder="0"
                  className="w-16 text-sm text-right border border-gray-200 rounded-md px-2 py-1 focus:outline-none focus:ring-2 focus:ring-blue-400"
                />
                <span className="text-xs text-gray-400">%</span>
                <button
                  onClick={applyGlobalDiscount}
                  disabled={applyingDiscount || !globalDiscount}
                  className="text-xs px-2.5 py-1 bg-gray-800 text-white rounded-md hover:bg-gray-700 disabled:opacity-40 transition-colors"
                >
                  {applyingDiscount ? "…" : "Appliquer"}
                </button>
              </div>
            </div>
            <span className="text-xs text-gray-400 italic">TVA : cliquer sur le badge de chaque ligne</span>
          </div>
        )}
        {canEdit && newComment !== null && (
          <div className="mx-4 mb-3 rounded-lg border border-gray-200 bg-gray-50 px-4 py-3 space-y-2">
            <div className="flex items-start gap-3">
              <span className="mt-0.5 shrink-0 text-[11px] px-1.5 py-0.5 rounded font-medium bg-gray-200 text-gray-600">Commentaire</span>
              <textarea
                autoFocus
                rows={2}
                value={newComment}
                onChange={e => setNewComment(e.target.value)}
                placeholder="Texte du commentaire…"
                className="flex-1 text-sm italic text-gray-700 bg-white border border-gray-200 rounded px-2 py-1 focus:border-blue-400 focus:outline-none resize-y"
              />
            </div>
            <div className="flex items-center gap-4 justify-end">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 mr-auto">
                <label className="flex items-center gap-1.5 text-xs text-gray-500 cursor-pointer select-none">
                  <input type="checkbox" checked={newCommentPrint} onChange={e => setNewCommentPrint(e.target.checked)} />
                  Imprimer sur la facture
                </label>
                <label className="flex items-center gap-1.5 text-xs text-gray-500 cursor-pointer select-none">
                  <input type="checkbox" checked={newCommentPrintDelivery} onChange={e => setNewCommentPrintDelivery(e.target.checked)} />
                  Imprimer sur le bon de livraison
                </label>
              </div>
              <button onClick={() => { setNewComment(null); setNewCommentPrint(true); setNewCommentPrintDelivery(false) }} className="text-xs text-gray-500 hover:text-gray-700">Annuler</button>
              <button
                onClick={addComment}
                disabled={addingComment || !newComment.trim()}
                className="text-xs px-3 py-1.5 rounded-md bg-blue-600 text-white hover:bg-blue-500 disabled:opacity-50"
              >
                {addingComment ? "Ajout…" : "Ajouter le commentaire"}
              </button>
            </div>
          </div>
        )}
        {lineError && (
          <div className="mx-4 mb-3 rounded-lg border border-red-200 bg-red-50 px-4 py-2 text-sm text-red-700">{lineError}</div>
        )}
        {/* R1: free lines left from before the rule block the emission (credit notes excepted) */}
        {isDraft && !isCreditNote && freeLines.length > 0 && (
          <div className="mx-4 mb-3 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
            {freeLines.length > 1 ? `${freeLines.length} lignes libres` : "1 ligne libre"} sans produit du catalogue.
            La facture ne pourra pas être émise tant qu&apos;elles ne sont pas rattachées à un produit ou un service du catalogue (ou supprimées).
          </div>
        )}
        {/* A2: stock per warehouse (internal, never printed) and non-blocking alerts; services and discounts never checked */}
        {!isCancelled && <StockAlert className="mx-4 my-3" facture={invoice.id} action={isDraft ? "Cette facture ne pourra pas être émise" : undefined}
          lines={invoice.lines.filter(l => l.line_type !== "comment").map(l => ({ product_id: l.product_id, quantity: delivery?.lines[l.id]?.remaining ?? (isDraft ? l.quantity : 0) }))} />}

        <div className="border-t border-gray-100 px-4 py-3 flex flex-col items-end gap-1 text-sm">
          <div className="flex gap-8 text-gray-600">
            <span>{t("totalHtLabel")}</span>
            <span className="font-medium text-gray-900">{formatCurrency(totalHT, invoice.currency as "USD" | "GNF" | "EUR")}</span>
          </div>
          {hasTva && (
            <div className="flex gap-8 text-gray-600">
              <span>TVA (18%)</span>
              <span className="font-medium text-gray-900">{formatCurrency(totalTVA, invoice.currency as "USD" | "GNF" | "EUR")}</span>
            </div>
          )}
          {hasTva && (
            <div className="flex gap-8 font-bold text-gray-900 text-base pt-1 border-t border-gray-200 mt-1">
              <span>Total TTC</span>
              <span>{formatCurrency(totalTTC, invoice.currency as "USD" | "GNF" | "EUR")}</span>
            </div>
          )}
        </div>
      </div>

      {/* Historique des paiements */}
      {invoice.payments.length > 0 && (
        <div className="bg-white rounded-xl border border-gray-100 shadow-sm overflow-hidden mb-6">
          <h2 className="font-semibold text-gray-800 px-5 py-4 border-b border-gray-50">{t("paymentsReceived")}</h2>
          <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-gray-50 border-b border-gray-100">
                <th className="text-left px-4 py-3 font-medium text-gray-600">{t("colDate")}</th>
                <th className="text-left px-4 py-3 font-medium text-gray-600">{t("colMethod")}</th>
                <th className="text-left px-4 py-3 font-medium text-gray-600 hidden sm:table-cell">{t("colReference")}</th>
                <th className="text-right px-4 py-3 font-medium text-gray-600">{t("colAmount")}</th>
                <th className="w-8" />
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-50">
              {invoice.payments.map(p => {
                const isFxLoss = p.method === "exchange_loss"
                return (
                  <tr key={p.id} className={isFxLoss ? "bg-amber-50/50" : undefined}>
                    <td className="px-4 py-3 text-gray-600">{formatDate(p.paid_at, locale)}</td>
                    <td className="px-4 py-3">
                      {isFxLoss ? (
                        <span className="inline-flex items-center gap-1 text-amber-700 font-medium text-xs">
                          <TrendingDown className="w-3 h-3" /> Perte sur change
                        </span>
                      ) : (
                        <span className="text-gray-600">{methodLabel[p.method] ?? p.method}</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-gray-500 font-mono text-xs hidden sm:table-cell">{p.reference ?? "—"}</td>
                    <td className={`px-4 py-3 text-right font-semibold ${isFxLoss ? "text-amber-700" : "text-emerald-700"}`}>
                      {isFxLoss ? "−" : "+"}{formatCurrency(p.amount, p.currency as "USD" | "GNF" | "EUR")}
                      {p.amount_in_invoice_currency != null && p.currency !== invoice.currency && (
                        <span className="block text-xs font-normal text-gray-400">
                          ≈ {formatCurrency(p.amount_in_invoice_currency, invoice.currency as "USD" | "GNF" | "EUR")} (taux {p.exchange_rate})
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right">
                      {allows(perms, "paiements.supprimer") && <button
                        onClick={() => deletePayment(p.id, p.amount, p.amount_in_invoice_currency)}
                        className="text-red-400 hover:text-red-600 transition-colors p-1 rounded hover:bg-red-50"
                        title="Annuler ce paiement"
                      >
                        <X className="w-4 h-4" />
                      </button>}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          </div>
        </div>
      )}

      {/* Bons de livraison liés */}
      {deliveryNotes.length > 0 && (
        <div className="bg-white rounded-xl border border-gray-100 shadow-sm overflow-hidden mb-6">
          <h2 className="font-semibold text-gray-800 px-5 py-4 border-b border-gray-50 flex items-center gap-2">
            <Truck className="w-4 h-4 text-gray-400" /> {t("deliveryNotes")}
          </h2>
          <div className="divide-y divide-gray-50">
            {deliveryNotes.map(dn => (
              <div key={dn.id} className="flex items-center justify-between px-5 py-3">
                <div className="flex items-center gap-3">
                  <span className="font-mono text-sm font-medium text-gray-900">{dn.number}</span>
                  <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${
                    dn.status === "delivered" ? "bg-emerald-100 text-emerald-700"
                    : dn.status === "cancelled" ? "bg-red-100 text-red-600"
                    : "bg-gray-100 text-gray-600"
                  }`}>
                    {dn.status === "delivered" ? t("dnDelivered") : dn.status === "cancelled" ? t("dnCancelled") : t("dnInProgress")}
                  </span>
                  {dn.delivery_date && (
                    <span className="text-xs text-gray-400">{formatDate(dn.delivery_date, locale)}</span>
                  )}
                </div>
                <Link
                  href={`/${locale}/ventes/bons-livraison/${dn.id}`}
                  className="text-sm text-blue-600 hover:text-blue-500 font-medium"
                >
                  {t("open")} →
                </Link>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="bg-white rounded-xl border border-gray-100 shadow-sm p-6">
        {/* E2: "notes" is printed on the invoice PDF, editable only while the invoice is a draft */}
        <p className="text-xs font-medium text-gray-400 uppercase tracking-wide mb-2">Commentaires destinés au client (imprimés)</p>
        <textarea
          value={notes}
          onChange={e => setNotes(e.target.value)}
          onBlur={e => { if (canEditPrintedNotes) saveNotes(e.target.value) }}
          readOnly={!canEditPrintedNotes}
          rows={4}
          placeholder={canEditPrintedNotes ? "Texte imprimé sur la facture..." : ""}
          className={`w-full text-sm text-gray-700 border border-gray-200 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500 resize-none ${!canEditPrintedNotes ? "bg-gray-50" : ""}`}
        />
        <p className={`text-xs mt-1 ${notesMessage && !notesMessage.ok ? "text-red-600" : "text-gray-400"}`}>
          {notesSaving
            ? "Sauvegarde..."
            : notesMessage
            ? notesMessage.text
            : canEditPrintedNotes
            ? "Ce texte apparaît sur la facture imprimée. Sauvegarde automatique à la perte du focus."
            : "Ce texte apparaît sur la facture imprimée. Il n'est modifiable que tant que la facture est en brouillon."}
        </p>

        {/* E2: internal notes are never printed, editable at any status */}
        <p className="text-xs font-medium text-gray-400 uppercase tracking-wide mb-2 mt-6">Commentaires internes (non imprimés)</p>
        <textarea
          value={internalNotes}
          onChange={e => setInternalNotes(e.target.value)}
          onBlur={e => { if (canEditInternalNotes) saveInternalNotes(e.target.value) }}
          readOnly={!canEditInternalNotes}
          rows={4}
          placeholder={canEditInternalNotes ? "Visible uniquement par l'équipe..." : ""}
          className={`w-full text-sm text-gray-700 border border-gray-200 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500 resize-none ${!canEditInternalNotes ? "bg-gray-50" : ""}`}
        />
        <p className={`text-xs mt-1 ${internalNotesMessage && !internalNotesMessage.ok ? "text-red-600" : "text-gray-400"}`}>
          {internalNotesSaving
            ? "Sauvegarde..."
            : internalNotesMessage
            ? internalNotesMessage.text
            : "Visibles uniquement dans le CRM. Sauvegarde automatique à la perte du focus."}
        </p>
      </div>

      {/* Activité */}
      <div className="bg-white rounded-xl border border-gray-100 shadow-sm p-6">
        <p className="text-xs font-medium text-gray-400 uppercase tracking-wide mb-4">Activité</p>
        <ActivityLog resource="invoice" resourceId={invoice.id} />
      </div>

      {/* Catalogue picker: add a line or attach a free line (creation inside, gated by "produits.gerer") */}
      {canEdit && (
        <ProductPickerDialog
          open={pickerTarget !== null}
          onClose={() => setPickerTarget(null)}
          title={pickerTarget === "new" ? "Ajouter une ligne" : "Rattacher la ligne à un produit ou un service"}
          locale={locale}
          currency={invoice.currency}
          initialQuery={pickerTarget && pickerTarget !== "new" ? (invoice.lines.find(l => l.id === pickerTarget)?.description ?? "") : ""}
          onSelect={p => {
            if (pickerTarget === "new") addLine(p)
            else if (pickerTarget) attachProduct(pickerTarget, p)
          }}
        />
      )}

      {/* Modal annulation facture */}
      <Modal open={cancelModalOpen} onClose={() => setCancelModalOpen(false)} title="Annuler la facture ?">
        <div className="space-y-4">
          <p className="text-sm text-gray-600">
            La facture <strong>{invoice.number}</strong> passera au statut <strong>Annulée</strong>. Elle restera visible mais ne sera plus active.
          </p>
          {invoice.total_paid > 0 && (
            <div className="rounded-lg bg-amber-50 border border-amber-200 px-4 py-3 text-sm text-amber-800">
              <strong>Attention :</strong> des paiements ont été enregistrés sur cette facture. L'annulation ne les supprime pas automatiquement.
            </div>
          )}
          <div className="flex justify-end gap-3 pt-2">
            <Button variant="secondary" onClick={() => setCancelModalOpen(false)}>Retour</Button>
            <Button variant="danger" onClick={cancelInvoice} disabled={saving}>
              {saving ? "Annulation…" : "Confirmer l'annulation"}
            </Button>
          </div>
        </div>
      </Modal>

      {/* Modal remise en brouillon facture */}
      <Modal open={resetToDraftModalOpen} onClose={() => setResetToDraftModalOpen(false)} title="Remettre en brouillon ?">
        <div className="space-y-4">
          {invoice.total_paid > 0 ? (
            <>
              <div className="rounded-lg bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-800">
                <strong>Attention :</strong> {invoice.status === "paid"
                  ? "Cette facture est soldée. Des paiements ont été enregistrés."
                  : "Des paiements partiels ont été enregistrés."
                } Remettre en brouillon ne supprimera pas ces paiements.
              </div>
              <p className="text-sm text-gray-600">
                Si vous continuez, la facture redeviendra modifiable mais les paiements resteront attachés.
              </p>
            </>
          ) : (
            <p className="text-sm text-gray-600">
              La facture <strong>{invoice.number}</strong> repassera au statut <strong>Brouillon</strong> et sera à nouveau modifiable.
            </p>
          )}
          <div className="flex justify-end gap-3 pt-2">
            <Button variant="secondary" onClick={() => setResetToDraftModalOpen(false)}>Retour</Button>
            <Button onClick={resetToDraft} disabled={saving}>
              {saving ? "En cours…" : "Remettre en brouillon"}
            </Button>
          </div>
        </div>
      </Modal>

      {/* Modal confirmation */}
      <Modal open={confirmModalOpen} onClose={() => { setConfirmModalOpen(false); setError(null) }} title={t("confirmInvoiceTitle")}>
        <div className="space-y-4">
          <p className="text-sm text-gray-600">
            {t("confirmInvoiceBody1")} <strong>{t("stepAccounted")}</strong>. {t("confirmInvoiceBody2")}
          </p>
          {error && <p className="text-sm text-red-600">{error}</p>}
          <div className="flex justify-end gap-3 pt-2">
            <Button variant="secondary" onClick={() => { setConfirmModalOpen(false); setError(null) }}>{t("cancel")}</Button>
            <Button onClick={confirmAndSend} disabled={saving}>
              {saving ? t("confirming") : t("confirmInvoiceBtn")}
            </Button>
          </div>
        </div>
      </Modal>

      {/* Modal paiement — style Odoo */}
      <Modal open={modalOpen} onClose={() => setModalOpen(false)} title={t("payModalTitle")}>
        <div className="space-y-0">
          {/* Grille 2 colonnes */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-8 gap-y-4 py-2">
            {/* Colonne gauche */}
            <div className="space-y-4">
              <div>
                <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-1">{t("journal")}</p>
                {treasuryAccounts.length > 0 ? (
                  <select
                    value={paymentForm.treasury_account_id}
                    onChange={e => setPaymentForm(f => ({ ...f, treasury_account_id: e.target.value }))}
                    className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white text-gray-800"
                  >
                    <option value="">— {t("noJournal")} —</option>
                    {treasuryAccounts.map(a => (
                      <option key={a.id} value={a.id}>{a.name} ({a.currency})</option>
                    ))}
                  </select>
                ) : (
                  <p className="text-sm text-gray-400 italic">{t("noAccountConfigured")}</p>
                )}
              </div>
              <div>
                <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-1">{t("paymentMethod")}</p>
                <select
                  value={paymentForm.method}
                  onChange={e => setPaymentForm(f => ({ ...f, method: e.target.value }))}
                  className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white text-gray-800"
                >
                  <option value="bank">{t("methodBankTransfer")}</option>
                  <option value="cash">{t("methodCash")}</option>
                  <option value="mobile">{t("methodOrangeMoney")}</option>
                  <option value="cheque">{t("methodCheque")}</option>
                  <option value="other">{t("methodOther")}</option>
                </select>
              </div>
              <div>
                <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-1">{t("reference")}</p>
                <input
                  type="text"
                  value={paymentForm.reference}
                  onChange={e => setPaymentForm(f => ({ ...f, reference: e.target.value }))}
                  placeholder={invoice.number}
                  className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 text-gray-800"
                />
              </div>
            </div>

            {/* Colonne droite */}
            <div className="space-y-4">
              <div>
                <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-1">{t("amount")}</p>
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    min="0.01"
                    step="any"
                    value={paymentForm.amount}
                    onChange={e => setPaymentForm(f => ({ ...f, amount: e.target.value }))}
                    className="flex-1 border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 font-semibold text-gray-900"
                  />
                  <select
                    value={paymentForm.currency}
                    onChange={e => setPaymentForm(f => ({ ...f, currency: e.target.value }))}
                    className="w-20 border border-gray-300 rounded-lg px-2 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white text-gray-700"
                  >
                    <option value="GNF">GNF</option>
                    <option value="XOF">XOF</option>
                    <option value="USD">USD</option>
                    <option value="EUR">EUR</option>
                  </select>
                </div>
                {paymentForm.currency !== invoice.currency && (
                  <div className="mt-2 text-xs rounded-lg px-3 py-2 bg-amber-50 border border-amber-200 text-amber-800">
                    {loadingRate ? (
                      "Récupération du taux de change…"
                    ) : (
                      <>
                        <label className="flex items-center gap-2 font-medium">
                          <span className="whitespace-nowrap">1 {paymentForm.currency} =</span>
                          <input
                            type="number" min="0" step="any" value={rateInput}
                            onChange={e => setRateInput(e.target.value)}
                            placeholder="taux appliqué"
                            className="w-36 rounded border border-amber-300 bg-white px-2 py-1 text-xs text-gray-900 focus:outline-none focus:ring-2 focus:ring-blue-500"
                            data-testid="rate-input"
                          />
                          <span>{invoice.currency}</span>
                        </label>
                        {exchangeRate && parseFloat(rateInput) > 0 && Math.abs(parseFloat(rateInput) - exchangeRate) / exchangeRate > 1e-9 && (
                          <span className="block text-[11px] text-amber-800">Taux modifié (taux de référence : {formatRate(exchangeRate)}).</span>
                        )}
                        {!exchangeRate && <span className="block text-[11px] text-red-700">Aucun taux de référence pour cette paire : saisissez le taux appliqué.</span>}
                        {rateInfo && (
                          <span className="block text-[11px] text-amber-700/80" data-testid="ref-rate">
                            {ageInDays(rateInfo.date) > DOC_RATES_STALE_DAYS ? "⚠ Taux ancien — " : ""}Taux de référence du {new Date(rateInfo.date + "T00:00:00Z").toLocaleDateString("fr-FR", { timeZone: "UTC" })} ({rateOrigin(rateInfo.notes)})
                          </span>
                        )}
                        {paymentForm.amount && !isNaN(parseFloat(paymentForm.amount)) && parseFloat(rateInput) > 0 && (
                          <span className="block font-semibold mt-1">
                            → {formatCurrency(roundAmount(parseFloat(paymentForm.amount) * parseFloat(rateInput), invoice.currency), invoice.currency as "USD" | "GNF" | "EUR")} crédités sur le solde de la facture
                          </span>
                        )}
                        <span className="block text-[11px] text-amber-700/80 mt-1">Saisissez le taux réellement appliqué par la banque ou prévu au contrat. Les frais bancaires ne s&apos;incluent pas dans le taux : enregistrez-les à part (mouvement de trésorerie).</span>
                      </>
                    )}
                  </div>
                )}
              </div>
              <div>
                <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-1">{t("settlementDate")}</p>
                <input
                  type="date"
                  value={paymentForm.paid_at}
                  onChange={e => setPaymentForm(f => ({ ...f, paid_at: e.target.value }))}
                  className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 text-gray-800"
                />
              </div>
              <div>
                <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-1">{t("memo")}</p>
                <input
                  type="text"
                  value={paymentForm.notes}
                  onChange={e => setPaymentForm(f => ({ ...f, notes: e.target.value }))}
                  placeholder={invoice.number}
                  className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 text-gray-800"
                />
              </div>
            </div>
          </div>

          {balance > 0 && parseFloat(paymentForm.amount) < balance && (
            <div className="bg-amber-50 border border-amber-200 rounded-lg px-4 py-3 text-sm text-amber-700 mt-3">
              {t("partialPaymentWarning")}{" "}
              <strong>{formatCurrency(balance - (parseFloat(paymentForm.amount) || 0), invoice.currency as "USD" | "GNF" | "EUR")}</strong>{" "}
              {t("partialPaymentWarningAfter")}
            </div>
          )}

          {error && <p className="text-sm text-red-600 mt-2">{error}</p>}

          <div className="flex gap-3 pt-4 border-t border-gray-100 mt-4">
            <Button onClick={savePayment} disabled={saving}>
              {saving ? t("saving") : t("createPayment")}
            </Button>
            <Button variant="secondary" onClick={() => setModalOpen(false)}>{t("ignore")}</Button>
          </div>
        </div>
      </Modal>

      {/* Modal note de crédit */}
      <Modal open={creditNoteModalOpen} onClose={() => { setCreditNoteModalOpen(false); setCreditNoteReason("") }} title="Créer un avoir">
        <div className="space-y-4">
          <p className="text-sm text-gray-600">
            Un avoir brouillon sera créé sur la facture <strong>{invoice.number}</strong>. Aucun avoir ne modifie le stock.
          </p>
          <fieldset className="space-y-2">
            <legend className="block text-sm font-medium text-gray-700 mb-1">Type d&apos;avoir</legend>
            {([
              ["commercial", "Avoir commercial", "Geste ou erreur de prix : les quantités à livrer ne changent pas."],
              ["annulation", "Annulation de marchandise non livrée", "Reprend les quantités restant à livrer : le reste à livrer diminue et la réservation est libérée."],
              ["retour", "Retour de marchandise", "Reprend les quantités revenues physiquement (bons de retour client validés) et pas encore avoirées. Aucun mouvement de stock : la remise en stock a déjà été faite par le bon de retour."],
            ] as const).map(([value, label, help]) => (
              <label key={value} className="flex items-start gap-2 text-sm cursor-pointer">
                <input type="radio" name="credit-kind" className="mt-1" checked={creditNoteKind === value} onChange={() => setCreditNoteKind(value)} />
                <span><span className="font-medium text-gray-800">{label}</span><br /><span className="text-gray-500">{help}</span></span>
              </label>
            ))}
          </fieldset>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Motif (optionnel)</label>
            <Input
              value={creditNoteReason}
              onChange={e => setCreditNoteReason(e.target.value)}
              placeholder="Ex. : retour marchandise, erreur de facturation…"
            />
          </div>
          {error && <p className="text-sm text-red-600">{error}</p>}
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" onClick={() => { setCreditNoteModalOpen(false); setCreditNoteReason("") }}>Annuler</Button>
            <Button onClick={createCreditNote} disabled={creatingCreditNote}>
              {creatingCreditNote ? "Création…" : "Créer l'avoir"}
            </Button>
          </div>
        </div>
      </Modal>

      {/* Zone d'impression — masquée à l'écran */}
      <div className="print-root hidden print:block">
        <DocumentLayout
          type="facture"
          number={invoice.number}
          date={invoice.issue_date ?? new Date().toISOString()}
          dueDate={invoice.due_date ?? undefined}
          settings={docSettings}
          recipientName={invoice.account?.name ?? "—"}
          recipientCountry={invoice.account?.country ?? undefined}
          lines={invoice.lines.map(l => ({
            description: l.description,
            quantity: l.quantity,
            unit_price: l.unit_price,
            discount: l.discount,
            line_type: l.line_type,
            print_on_pdf: l.print_on_pdf,
          }))}
          notes={invoice.notes ?? undefined}
          currency={invoice.currency}
          locale={locale}
        />
      </div>
    </div>
  )
}
