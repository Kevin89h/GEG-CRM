"use client"

import { useState, useEffect, useRef } from "react"
import { useRouter } from "next/navigation"
import {
  Truck, Trash2, Plus, Star, ChevronRight, Package,
  MessageSquare, FileText, Printer, X, Check,
  Info, MoreHorizontal, Paperclip, Download,
} from "lucide-react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { Input } from "@/components/ui/Input"
import { Select } from "@/components/ui/Select"
import { Modal } from "@/components/ui/Modal"
import { getCompanyClientBrowser } from "@/lib/supabase/company-client-browser"
import { formatCurrency, formatDate } from "@/lib/utils"
import DocumentLayout from "@/components/print/DocumentLayout"
import { usePerms } from "@/components/PermissionsProvider"

/** Internal note of a purchase order (A4), returned by GET /api/achats/[id]/notes */
interface OrderNote { id: string; text: string; created_at: string; author: string }

interface LandedLine {
  line_id: string
  product_id: string | null
  description: string
  quantity: number
  fob_unit_price: number
  fob_total: number
  allocated_costs: number
  landed_total: number
  landed_unit_price: number
  warehouse_id: string | null
  /** quantity already received on this line (cumulated receptions) */
  qty_received?: number
  /** type of the catalogue sheet: services are received without stock (T-01) */
  product_type?: string | null
}

/** M3: a customer invoice line that can receive goods delivered directly by the supplier */
interface DirectTarget { invoice_line_id: string; product_id: string; label: string; remaining: number }

interface Cost {
  id: string
  type: string
  label: string
  amount: number
  currency: string
}

interface Order {
  id: string
  number: string
  status: string
  supplier_name: string
  currency: string
  incoterm: string
  order_date: string
  expected_date: string | null
  notes: string | null
  freight_cost: number
  insurance_cost: number
  global_discount_pct: number
  project_code?: string | null
  terms_conditions?: string | null
  commission_client?: number | null
  pret_montant?: number | null
  pret_devise?: string | null
  pret_entite?: string | null
  pret_echeance?: string | null
}

interface Warehouse { id: string; name: string; city: string | null; kind?: string }
interface ExchangeRate { from_currency: string; to_currency: string; rate: number; effective_date: string }

interface ReceptionLine { id: string; description: string; quantity: number; unit_price: number; warehouse_id: string | null }
interface Reception { id: string; number: string; received_at: string; purchase_reception_lines: ReceptionLine[] }

interface Props {
  order: Order
  lines: LandedLine[]
  costs: Cost[]
  warehouses: Warehouse[]
  exchangeRates: ExchangeRate[]
  locale: string
  receptions?: Reception[]
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  docSettings?: Record<string, any>
  directTargets?: DirectTarget[]
}

function getStepIndex(status: string) {
  if (status === "received" || status === "confirmed") return 2
  if (status === "sent") return 1
  return 0
}

function getRate(rates: ExchangeRate[], from: string, to: string): number | null {
  if (from === to) return 1
  const match = rates
    .filter(r => r.from_currency === from && r.to_currency === to)
    .sort((a, b) => b.effective_date.localeCompare(a.effective_date))[0]
  return match ? Number(match.rate) : null
}

type Tab = "produits" | "receptions" | "autres"

export default function AchatDetailClient({ order, lines: initialLines, costs: initialCosts, warehouses, exchangeRates, locale, receptions = [], docSettings = {}, directTargets = [] }: Props) {
  const t = useTranslations("achats")
  const router = useRouter()
  const { can } = usePerms()
  // Display only (D2): the API checks the same keys and statuses again
  const canModify = can("achats.modifier")
  const canReceive = can("achats.receptionner")
  // Voiding is impossible once anything was received (B1)
  const canCancel = can("achats.annuler") && !["partial", "received"].includes(order.status) && receptions.length === 0
  const canCreateSupplierInvoice = can("factures_fournisseurs.gerer")
  const canAddDocument = can("documents.ajouter")
  const canDelete = can("suppression")
  const [lines, setLines] = useState(initialLines)
  // D3: quantity received NOW per line, by default what REMAINS to receive (never the whole order again)
  const remainingOf = (l: LandedLine) => Math.max(0, l.quantity - Number(l.qty_received ?? 0))
  const isGoods = (l: LandedLine) => !["service", "discount"].includes(l.product_type ?? "")
  const [receiveQty, setReceiveQty] = useState<Record<string, string>>(() => Object.fromEntries(initialLines.map(l => [l.line_id, String(Math.max(0, l.quantity - Number(l.qty_received ?? 0)))])))
  const [directLine, setDirectLine] = useState<Record<string, string>>({})
  const qtyToReceive = (l: LandedLine) => Math.max(0, Number(receiveQty[l.line_id] ?? 0) || 0)
  const directWarehouseId = warehouses.find(w => w.kind === "direct")?.id ?? null
  const [costs, setCosts] = useState(initialCosts)
  const [saving, setSaving] = useState(false)
  const [statusMsg, setStatusMsg] = useState("")
  const [tab, setTab] = useState<Tab>("produits")
  const [editingLineId, setEditingLineId] = useState<string | null>(null)
  const [editLineForm, setEditLineForm] = useState({ description: "", quantity: "", fob_unit_price: "" })
  const [editLineSaving, setEditLineSaving] = useState(false)
  const [addingLine, setAddingLine] = useState(false)
  const [newLine, setNewLine] = useState({ description: "", quantity: "", fob_unit_price: "" })
  const [addLineSaving, setAddLineSaving] = useState(false)
  const [receiveConfirmOpen, setReceiveConfirmOpen] = useState(false)
  const [newCost, setNewCost] = useState({ type: "transport_maritime", label: t("costTypeTransportMaritime"), amount: "", currency: order.currency })
  const [chatMsg, setChatMsg] = useState("")
  // Internal notes of the order (A4): stored by /api/achats/[id]/notes, no e-mail is sent
  const [notes, setNotes] = useState<OrderNote[]>([])
  const [notesLoading, setNotesLoading] = useState(true)
  const [notesLoadError, setNotesLoadError] = useState<string | null>(null)
  const [noteSaving, setNoteSaving] = useState(false)
  const [noteFeedback, setNoteFeedback] = useState<{ ok: boolean; text: string } | null>(null)
  const noteInputRef = useRef<HTMLTextAreaElement>(null)
  // Conditions / notes PRINTED on the purchase order (purchase_orders.notes, F5): distinct from the internal notes above
  const [printedTerms, setPrintedTerms] = useState(order.notes ?? "")
  const [savedPrintedTerms, setSavedPrintedTerms] = useState(order.notes ?? "")
  const [printedTermsSaving, setPrintedTermsSaving] = useState(false)
  const [printedTermsFeedback, setPrintedTermsFeedback] = useState<{ ok: boolean; text: string } | null>(null)
  const [attachments, setAttachments] = useState<{ name: string; url: string; size: number }[]>([])
  const [uploading, setUploading] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)

  // Saves the printed conditions: PATCH /api/achats/[id] { notes } (409 when the order is cancelled)
  async function savePrintedTerms() {
    setPrintedTermsSaving(true)
    setPrintedTermsFeedback(null)
    try {
      const res = await fetch(`/api/achats/${order.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ notes: printedTerms }),
      })
      const json = await res.json().catch(() => null) as { notes?: string | null; error?: string } | null
      if (!res.ok) {
        setPrintedTermsFeedback({ ok: false, text: json?.error ?? `Erreur ${res.status}` })
      } else {
        const saved = json?.notes ?? ""
        setPrintedTerms(saved)
        setSavedPrintedTerms(saved)
        setPrintedTermsFeedback({ ok: true, text: "Conditions enregistrées" })
      }
    } catch {
      setPrintedTermsFeedback({ ok: false, text: "Erreur réseau" })
    }
    setPrintedTermsSaving(false)
  }

  // Fetches the internal notes (newest first): { notes } on success, { error } otherwise
  async function fetchNotes(orderId: string): Promise<{ notes?: OrderNote[]; error?: string }> {
    try {
      const res = await fetch(`/api/achats/${orderId}/notes`)
      const json = await res.json().catch(() => null) as { notes?: OrderNote[]; error?: string } | null
      if (!res.ok) return { error: json?.error ?? `Erreur ${res.status}` }
      return { notes: json?.notes ?? [] }
    } catch {
      return { error: "Erreur réseau" }
    }
  }

  function applyNotes(result: { notes?: OrderNote[]; error?: string }) {
    if (result.notes) { setNotes(result.notes); setNotesLoadError(null) }
    else setNotesLoadError(result.error ?? "Erreur")
    setNotesLoading(false)
  }

  // Load the internal notes on mount
  useEffect(() => {
    let cancelled = false
    async function loadNotes() {
      const result = await fetchNotes(order.id)
      if (!cancelled) applyNotes(result)
    }
    loadNotes()
    return () => { cancelled = true }
  }, [order.id])

  // Load existing attachments from storage on mount
  useEffect(() => {
    async function loadAttachments() {
      const { supabase } = getCompanyClientBrowser()
      const { data } = await supabase.storage.from("documents").list(`achats/${order.id}`)
      if (!data) return
      const files = await Promise.all(data.map(async f => {
        const { data: { publicUrl } } = supabase.storage.from("documents").getPublicUrl(`achats/${order.id}/${f.name}`)
        return { name: f.name, url: publicUrl, size: f.metadata?.size ?? 0 }
      }))
      setAttachments(files)
    }
    loadAttachments()
  }, [order.id])

  async function uploadAttachment(file: File) {
    setUploading(true)
    const { supabase } = getCompanyClientBrowser()
    const path = `achats/${order.id}/${file.name}`
    const { error } = await supabase.storage.from("documents").upload(path, file, { upsert: true })
    if (!error) {
      const { data: { publicUrl } } = supabase.storage.from("documents").getPublicUrl(path)
      setAttachments(prev => [...prev.filter(a => a.name !== file.name), { name: file.name, url: publicUrl, size: file.size }])
    }
    setUploading(false)
  }

  async function deleteAttachment(name: string) {
    const { supabase } = getCompanyClientBrowser()
    await supabase.storage.from("documents").remove([`achats/${order.id}/${name}`])
    setAttachments(prev => prev.filter(a => a.name !== name))
  }

  function formatSize(bytes: number) {
    if (bytes < 1024) return `${bytes} o`
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} Ko`
    return `${(bytes / (1024 * 1024)).toFixed(1)} Mo`
  }

  const costTypeLabel: Record<string, string> = {
    transport_maritime: t("costTypeTransportMaritime"),
    transport_routier: t("costTypeTransportRoutier"),
    douane: t("costTypeDouane"),
    tva_avance: t("costTypeTvaAvance"),
    transport_entrepot: t("costTypeTransportEntrepot"),
    dechargement: t("costTypeDechargement"),
    autre: t("costTypeAutre"),
  }

  const STATUS_STEPS = [
    { key: "draft",     label: t("statusDraft") },
    { key: "sent",      label: t("statusSent") },
    { key: "confirmed", label: t("statusConfirmed") },
  ]

  const isDraft = !["received", "cancelled"].includes(order.status)
  const isReceived = order.status === "received"
  // F5: printed conditions editable with "achats.modifier" unless the order is cancelled (server answers 409)
  const canEditPrintedTerms = canModify && order.status !== "cancelled"
  const cur = order.currency as "USD" | "GNF" | "EUR"
  const stepIndex = getStepIndex(order.status)
  const [statusChanging, setStatusChanging] = useState(false)

  async function changeStatus(to: string) {
    setStatusChanging(true)
    const { supabase } = getCompanyClientBrowser()
    const { data: { user } } = await supabase.auth.getUser()
    const res = await fetch(`/api/achats/${order.id}/status`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: to, user_id: user?.id }),
    })
    const json = await res.json()
    if (!res.ok) {
      setStatusMsg(json.error ?? "Erreur changement de statut")
      setStatusChanging(false)
      return
    }
    router.refresh()
    setStatusChanging(false)
  }

  async function cancelOrder() {
    if (!confirm(t("confirmCancel"))) return
    const res = await fetch(`/api/achats/${order.id}/cancel`, { method: "POST" })
    const json = await res.json()
    if (!res.ok) { alert(json.error ?? "Erreur lors de l'annulation"); return }
    router.push(`/${locale}/achats`)
  }

  function handlePrint() {
    window.print()
  }

  function handlePdf() {
    window.open(`/${locale}/achats/${order.id}/pdf`, "_blank")
  }

  // Saves an internal note (A4). Feedback "Note enregistrée" only when the server confirmed it.
  async function saveNote() {
    if (!canModify || noteSaving) return
    const text = chatMsg.trim()
    if (!text) {
      noteInputRef.current?.focus()
      setNoteFeedback({ ok: false, text: "Saisissez le texte de la note." })
      return
    }
    setNoteSaving(true)
    setNoteFeedback(null)
    try {
      const res = await fetch(`/api/achats/${order.id}/notes`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text }),
      })
      const json = await res.json().catch(() => null) as { error?: string } | null
      if (!res.ok) {
        setNoteFeedback({ ok: false, text: `Note non enregistrée : ${json?.error ?? `erreur ${res.status}`}` })
        return
      }
      setChatMsg("")
      setNoteFeedback({ ok: true, text: "Note enregistrée" })
      applyNotes(await fetchNotes(order.id))
    } catch {
      setNoteFeedback({ ok: false, text: "Note non enregistrée : erreur réseau, veuillez réessayer" })
    } finally {
      setNoteSaving(false)
    }
  }

  function goToNewInvoice() {
    const params = new URLSearchParams({
      order_id: order.id,
      supplier: order.supplier_name,
      currency: order.currency,
      reference: order.number,
    })
    router.push(`/${locale}/comptabilite/factures-fournisseurs/nouveau?${params.toString()}`)
  }

  const totalFOB = lines.reduce((s, l) => s + l.fob_total, 0)
  const discountAmt = totalFOB * (order.global_discount_pct / 100)
  const totalAfterDiscount = totalFOB - discountAmt
  const totalCosts = costs.reduce((s, c) => s + c.amount, 0)
  // AR-6: insurance and advance VAT are paid but excluded from the cost price (same rule as the stock engine, cout_approche)
  const landedCosts = costs.filter(c => !["assurance", "tva_avance"].includes(c.type ?? ""))
  const excludedCosts = totalCosts - landedCosts.reduce((s, c) => s + c.amount, 0)
  const totalLanded = totalAfterDiscount + totalCosts

  const rateToGNF = getRate(exchangeRates, order.currency, "GNF")
  const showGNF = order.currency !== "GNF" && rateToGNF !== null

  function updateWarehouse(lineId: string, warehouseId: string) {
    setLines(prev => prev.map(l => l.line_id === lineId ? { ...l, warehouse_id: warehouseId } : l))
  }

  function startEditLine(l: LandedLine) {
    setEditingLineId(l.line_id)
    setEditLineForm({ description: l.description, quantity: String(l.quantity), fob_unit_price: String(l.fob_unit_price) })
  }

  async function saveEditLine() {
    if (!editingLineId) return
    setEditLineSaving(true)
    const res = await fetch(`/api/achats/${order.id}/lines/${editingLineId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        description: editLineForm.description,
        quantity: parseFloat(editLineForm.quantity),
        fob_unit_price: parseFloat(editLineForm.fob_unit_price),
      }),
    })
    if (res.ok) {
      const qty = parseFloat(editLineForm.quantity)
      const price = parseFloat(editLineForm.fob_unit_price)
      setLines(prev => prev.map(l =>
        l.line_id === editingLineId
          ? { ...l, description: editLineForm.description, quantity: qty, fob_unit_price: price, fob_total: qty * price }
          : l
      ))
      setEditingLineId(null)
    } else {
      const j = await res.json()
      setStatusMsg(j.error ?? "Erreur modification")
    }
    setEditLineSaving(false)
  }

  async function deleteLine(lineId: string) {
    if (!confirm("Supprimer cette ligne ?")) return
    const res = await fetch(`/api/achats/${order.id}/lines/${lineId}`, { method: "DELETE" })
    if (res.ok) {
      setLines(prev => prev.filter(l => l.line_id !== lineId))
    } else {
      const j = await res.json()
      setStatusMsg(j.error ?? "Erreur suppression")
    }
  }

  async function addLine() {
    if (!newLine.description || !newLine.quantity || !newLine.fob_unit_price) return
    setAddLineSaving(true)
    const qty = parseFloat(newLine.quantity)
    const price = parseFloat(newLine.fob_unit_price)
    const res = await fetch(`/api/achats/${order.id}/lines`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ description: newLine.description, quantity: qty, fob_unit_price: price, position: lines.length }),
    })
    if (res.ok) {
      const data = await res.json()
      setLines(prev => [...prev, {
        line_id: data.id,
        product_id: data.product_id ?? null,
        description: data.description,
        quantity: qty,
        fob_unit_price: price,
        fob_total: qty * price,
        allocated_costs: 0,
        landed_total: qty * price,
        landed_unit_price: price,
        warehouse_id: null,
      }])
      setNewLine({ description: "", quantity: "", fob_unit_price: "" })
      setAddingLine(false)
    } else {
      const j = await res.json()
      setStatusMsg(j.error ?? "Erreur ajout")
    }
    setAddLineSaving(false)
  }

  async function addCost() {
    if (!newCost.amount) return
    const res = await fetch(`/api/achats/${order.id}/costs`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        type: newCost.type,
        label: newCost.label,
        amount: parseFloat(newCost.amount),
        currency: newCost.currency,
      }),
    })
    const json = await res.json()
    if (res.ok) {
      setCosts(prev => [...prev, json as Cost])
      setNewCost(f => ({ ...f, amount: "" }))
    } else {
      setStatusMsg(json.error ?? "Erreur ajout coût")
    }
  }

  async function removeCost(costId: string) {
    const res = await fetch(`/api/achats/costs/${costId}`, { method: "DELETE" })
    if (res.ok) {
      setCosts(prev => prev.filter(c => c.id !== costId))
    } else {
      const json = await res.json()
      setStatusMsg(json.error ?? "Erreur suppression coût")
    }
  }

  function receive() {
    const toReceive = lines.filter(l => qtyToReceive(l) > 0)
    if (!toReceive.length) { setStatusMsg("Aucune quantité à réceptionner"); return }
    const over = toReceive.find(l => qtyToReceive(l) > remainingOf(l))
    if (over) { setStatusMsg(`Quantité supérieure au reste à recevoir : « ${over.description} » (reste ${remainingOf(over)})`); return }
    if (toReceive.some(l => isGoods(l) && !l.warehouse_id)) {
      setStatusMsg(t("assignWarehouseError"))
      return
    }
    if (toReceive.some(l => l.warehouse_id === directWarehouseId && !directLine[l.line_id])) {
      setStatusMsg("Livraison directe : choisissez la ligne de facture du client")
      return
    }
    setStatusMsg("")
    setReceiveConfirmOpen(true)
  }

  async function doReceive() {
    setReceiveConfirmOpen(false)
    setSaving(true)
    const { supabase } = getCompanyClientBrowser()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) { setSaving(false); return }

    const orderFOBTotal = lines.reduce((s, l) => s + l.fob_total, 0)
    const discountTotal = orderFOBTotal * (order.global_discount_pct / 100)
    const totalExtra = landedCosts.reduce((s, c) => s + c.amount, 0)

    const received = lines.filter(l => qtyToReceive(l) > 0)
    const productUpdates = received
      .filter(l => l.product_id && isGoods(l))
      .map(l => {
        const lineDiscount2 = orderFOBTotal > 0 ? discountTotal * (l.fob_total / orderFOBTotal) : 0
        const lineFOBNet2 = l.fob_total - lineDiscount2
        const allocated = orderFOBTotal > 0 ? totalExtra * (l.fob_total / orderFOBTotal) : 0
        const landedUnit = l.quantity > 0 ? (lineFOBNet2 + allocated) / l.quantity : 0
        const buyPriceGNF = showGNF && rateToGNF ? Math.round(landedUnit * rateToGNF) : landedUnit
        return {
          product_id: l.product_id!,
          buy_price: buyPriceGNF,
          buy_price_currency: showGNF ? "GNF" : order.currency,
        }
      })

    const receptionLines = received.map(l => {
      const lineDiscount3 = orderFOBTotal > 0 ? discountTotal * (l.fob_total / orderFOBTotal) : 0
      const lineFOBNet3 = l.fob_total - lineDiscount3
      const allocated3 = orderFOBTotal > 0 ? totalExtra * (l.fob_total / orderFOBTotal) : 0
      const landedUnit3 = l.quantity > 0 ? (lineFOBNet3 + allocated3) / l.quantity : 0
      return {
        order_line_id: l.line_id,
        quantity: qtyToReceive(l),
        unit_price: landedUnit3,
        warehouse_id: isGoods(l) ? l.warehouse_id : null,
        invoice_line_id: l.warehouse_id === directWarehouseId ? directLine[l.line_id] ?? null : null,
        notes: `Réception ${order.number} — PR : ${formatCurrency(landedUnit3, cur)}/u`,
      }
    })

    const res = await fetch(`/api/achats/${order.id}/receive`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ productUpdates, receptionLines }),
    })
    const json = await res.json()
    if (!res.ok) {
      setStatusMsg(json.error ?? "Erreur lors de la réception")
      setSaving(false)
      return
    }

    router.push(`/${locale}/achats/${order.id}`)
    router.refresh()
  }

  const statusLabel = isReceived ? t("statusConfirmed") : isDraft ? t("statusDraft") : t("statusSent")
  const lineCount = lines.length

  return (
    <div className="-m-6 min-h-screen bg-gray-50/50">
      {/* ── Breadcrumb bar ── */}
      <div className="bg-white border-b border-gray-200 px-6 py-2.5 flex items-center gap-2 text-sm">
        <button
          onClick={() => router.push(`/${locale}/achats`)}
          className="px-3 py-1.5 border border-gray-200 rounded text-xs font-medium text-gray-700 hover:bg-gray-50 transition"
        >
          {t("new")}
        </button>
        <div className="h-4 w-px bg-gray-200" />
        <Link href={`/${locale}/achats`} className="text-[#7c3aed] font-medium text-xs hover:underline">
          {t("priceRequests")}
        </Link>
        <ChevronRight className="w-3.5 h-3.5 text-gray-400" />
        <span className="text-xs text-gray-700 font-medium">{order.number || t("new")}</span>
        <span className="text-xs text-gray-400">⚙</span>

        {/* Smart button */}
        {lineCount > 0 && (
          <div className="ml-auto flex items-center gap-2">
            <div className="flex items-center gap-1.5 px-3 py-1.5 border border-gray-200 rounded text-xs font-medium text-gray-700 bg-white hover:bg-gray-50 cursor-pointer">
              <Truck className="w-3.5 h-3.5 text-blue-500" />
              {t("received")} {isReceived ? lineCount : 0}
            </div>
          </div>
        )}
      </div>

      {/* ── Action buttons + Status pipeline ── */}
      <div className="bg-white border-b border-gray-200 px-6 py-2 flex items-center gap-2">
        {/* Actions */}
        <div className="flex items-center gap-1.5 flex-wrap">
          {/* Contextual status progression buttons */}
          {canModify && order.status === "draft" && (
            <button
              onClick={() => changeStatus("confirmed")}
              disabled={statusChanging}
              className="px-3 py-1.5 text-xs font-semibold rounded bg-blue-600 text-white hover:bg-blue-700 transition disabled:opacity-50"
            >
              {statusChanging ? "…" : "Confirmer la commande"}
            </button>
          )}
          {canModify && order.status === "confirmed" && (
            <button
              onClick={() => changeStatus("ordered")}
              disabled={statusChanging}
              className="px-3 py-1.5 text-xs font-semibold rounded bg-blue-700 text-white hover:bg-blue-800 transition disabled:opacity-50"
            >
              {statusChanging ? "…" : "Marquer comme commandée"}
            </button>
          )}
          {canModify && order.status === "ordered" && (
            <button
              onClick={() => changeStatus("in_transit")}
              disabled={statusChanging}
              className="px-3 py-1.5 text-xs font-semibold rounded bg-orange-500 text-white hover:bg-orange-600 transition disabled:opacity-50"
            >
              {statusChanging ? "…" : "En transit"}
            </button>
          )}
          {canReceive && (order.status === "in_transit" || order.status === "partial") && (
            <button
              onClick={receive}
              disabled={saving}
              className="px-3 py-1.5 text-xs font-semibold rounded bg-[#017e84] text-white hover:bg-[#016b70] transition disabled:opacity-50"
            >
              {saving ? t("receiving") : t("receive")}
            </button>
          )}
          {statusMsg && (
            <span className="text-xs font-medium text-red-600 bg-red-50 border border-red-200 px-2 py-1 rounded">
              ⚠ {statusMsg}
            </span>
          )}
          {canCreateSupplierInvoice && isReceived && (
            <button onClick={goToNewInvoice} className="px-3 py-1.5 text-xs font-semibold rounded bg-[#017e84] text-white hover:opacity-90 transition">
              {t("loadInvoice")}
            </button>
          )}
          <button onClick={handlePdf} className="px-3 py-1.5 text-xs font-medium rounded border border-gray-300 bg-white text-gray-700 hover:bg-gray-50 transition flex items-center gap-1.5">
            <FileText className="w-3.5 h-3.5" /> PDF
          </button>
          <button onClick={handlePrint} className="px-3 py-1.5 text-xs font-medium rounded border border-gray-300 bg-white text-gray-700 hover:bg-gray-50 transition flex items-center gap-1.5">
            <Printer className="w-3.5 h-3.5" /> {t("print")}
          </button>
          <button className="px-3 py-1.5 text-xs font-medium rounded border border-gray-300 bg-white text-gray-700 hover:bg-gray-50 transition flex items-center gap-1.5">
            <MoreHorizontal className="w-3.5 h-3.5" /> ...
          </button>
          {canCancel && order.status !== "cancelled" && (
            <button onClick={cancelOrder} className="px-3 py-1.5 text-xs font-medium rounded border border-gray-300 bg-white text-red-600 hover:bg-red-50 transition flex items-center gap-1.5">
              <X className="w-3.5 h-3.5" /> {t("cancel")}
            </button>
          )}
        </div>

        {/* Status pipeline */}
        <div className="ml-auto flex items-center gap-0">
          {STATUS_STEPS.map((step, i) => {
            const active = i === stepIndex
            const done = i < stepIndex
            return (
              <div
                key={step.key}
                className={`flex items-center ${i > 0 ? "-ml-2" : ""}`}
                style={{ zIndex: STATUS_STEPS.length - i }}
              >
                {i > 0 && (
                  <div className={`w-4 h-7 -skew-x-6 ${done ? "bg-[#017e84]" : active ? "bg-white border border-gray-300" : "bg-gray-100"}`} />
                )}
                <div className={`px-4 py-1.5 text-xs font-medium ${i > 0 ? "pl-3" : "pl-4"} pr-5 ${
                  done ? "bg-[#017e84] text-white" :
                  active ? "bg-white border border-gray-300 text-gray-800 font-semibold" :
                  "bg-gray-100 text-gray-400"
                }`}>
                  {done && <Check className="w-3 h-3 inline mr-1" />}
                  {step.label}
                </div>
              </div>
            )
          })}
        </div>

        {/* Right panel actions */}
        <div className="flex items-center gap-1 ml-4 border-l border-gray-200 pl-4">
          {canModify && (
            <button onClick={saveNote} disabled={noteSaving} title="Enregistre une note interne sur la commande (aucun e-mail n'est envoyé)"
              className="px-2.5 py-1.5 text-xs font-semibold rounded bg-[#7c3aed] text-white hover:bg-[#6d28d9] transition flex items-center gap-1.5 disabled:opacity-50">
              <MessageSquare className="w-3.5 h-3.5" /> {noteSaving ? "Enregistrement…" : "Enregistrer la note interne"}
            </button>
          )}
          {canModify && (
            <button onClick={() => noteInputRef.current?.focus()} className="px-2.5 py-1.5 text-xs font-medium rounded border border-gray-200 text-gray-600 hover:bg-gray-50 transition">
              {t("note")}
            </button>
          )}
          <button onClick={() => router.push(`/${locale}/activities`)} className="px-2.5 py-1.5 text-xs font-medium rounded border border-gray-200 text-gray-600 hover:bg-gray-50 transition">
            {t("activity")}
          </button>
        </div>
      </div>

      {/* ── Main content: 2-column layout ── */}
      <div className="flex gap-0 h-[calc(100vh-130px)]">
        {/* Left: Form */}
        <div className="flex-1 overflow-y-auto">
          <div className="p-6 max-w-4xl">
            {/* Exchange rate warning */}
            {order.currency !== "GNF" && !rateToGNF && (
              <div className="mb-4 flex items-center gap-2 text-xs px-3 py-2 bg-amber-50 border border-amber-200 rounded text-amber-700">
                <Info className="w-3.5 h-3.5 flex-shrink-0" />
                {t("noExchangeRateWarning", { currency: order.currency })}
              </div>
            )}

            {/* Document title */}
            <p className="text-xs text-gray-400 font-medium mb-1">{statusLabel}</p>
            <div className="flex items-center gap-3 mb-6">
              <Star className="w-5 h-5 text-gray-300 hover:text-amber-400 cursor-pointer transition" />
              <h1 className="text-3xl font-bold text-gray-800">{order.number || t("new")}</h1>
            </div>

            {/* Form grid */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-12 gap-y-4 mb-6 text-sm">
              <div className="space-y-3">
                <div className="flex items-baseline gap-3">
                  <label className="text-xs text-gray-500 w-36 flex-shrink-0 flex items-center gap-1">
                    {t("supplier")}
                  </label>
                  <span className="font-medium text-[#7c3aed]">{order.supplier_name}</span>
                </div>
                <div className="flex items-baseline gap-3">
                  <label className="text-xs text-gray-500 w-36 flex-shrink-0">{t("supplierReference")}</label>
                  <span className="text-gray-700">{order.incoterm || "—"}</span>
                </div>
                <div className="flex items-baseline gap-3">
                  <label className="text-xs text-gray-500 w-36 flex-shrink-0">{t("currency")}</label>
                  <span className={`font-medium ${order.currency === "GNF" ? "text-gray-700" : "text-[#7c3aed]"}`}>{order.currency}</span>
                </div>
              </div>
              <div className="space-y-3">
                <div className="flex items-baseline gap-3">
                  <label className="text-xs text-gray-500 w-44 flex-shrink-0">{t("orderDeadline")}</label>
                  <span className="text-gray-700">
                    {order.order_date ? formatDate(order.order_date, locale) : "—"}
                  </span>
                </div>
                <div className="flex items-baseline gap-3">
                  <label className="text-xs text-gray-500 w-44 flex-shrink-0">{t("expectedArrival")}</label>
                  <span className="text-gray-700">
                    {order.expected_date ? formatDate(order.expected_date, locale) : "—"}
                  </span>
                </div>
                <div className="flex items-baseline gap-3">
                  <label className="text-xs text-gray-500 w-44 flex-shrink-0">{t("deliverTo")}</label>
                  <span className="text-[#7c3aed] text-xs">GEG SAS Guinée : {t("receptions")}</span>
                </div>
              </div>
            </div>

            {/* Tabs */}
            <div className="border-b border-gray-200 mb-0">
              <div className="flex gap-0">
                {[
                  { key: "produits" as Tab, label: t("tabProducts") },
                  { key: "receptions" as Tab, label: `Réceptions${receptions.length > 0 ? ` (${receptions.length})` : ""}` },
                  { key: "autres" as Tab, label: t("tabOtherInfo") },
                ].map(tb => (
                  <button
                    key={tb.key}
                    onClick={() => setTab(tb.key)}
                    className={`px-5 py-2.5 text-sm font-medium border-b-2 transition ${
                      tab === tb.key
                        ? "border-[#7c3aed] text-[#7c3aed]"
                        : "border-transparent text-gray-500 hover:text-gray-700"
                    }`}
                  >
                    {tb.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Tab: Produits */}
            {tab === "produits" && (
              <div className="bg-white border border-t-0 border-gray-200 rounded-b-lg overflow-hidden mb-4">
                <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-gray-200 text-xs text-gray-500 font-medium bg-gray-50">
                      <th className="text-left px-4 py-3 w-8"></th>
                      <th className="text-left px-4 py-3">{t("colProduct")}</th>
                      <th className="text-left px-4 py-3">{t("colAnalytic")}</th>
                      <th className="text-right px-4 py-3">{t("colQuantity")}</th>
                      <th className="text-right px-4 py-3">{t("colReceived")}</th>
                      <th className="text-left px-4 py-3">{t("colUnit")}</th>
                      <th className="text-right px-4 py-3">{t("colUnitPrice")}</th>
                      <th className="text-right px-4 py-3">{t("colTaxes")}</th>
                      <th className="text-right px-4 py-3">{t("colAmount")}</th>
                      {isDraft && <th className="text-left px-4 py-3">{t("colWarehouse")}</th>}
                      <th className="px-4 py-3 w-16"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {lines.map(l => {
                      const orderFOBTotal = lines.reduce((s, x) => s + x.fob_total, 0)
                      const totalExtra = landedCosts.reduce((s, c) => s + c.amount, 0)
                      const lineDiscount = orderFOBTotal > 0 ? (orderFOBTotal * (order.global_discount_pct / 100)) * (l.fob_total / orderFOBTotal) : 0
                      const lineFOBNet = l.fob_total - lineDiscount
                      const allocated = orderFOBTotal > 0 ? totalExtra * (l.fob_total / orderFOBTotal) : 0
                      const landedUnit = l.quantity > 0 ? (lineFOBNet + allocated) / l.quantity : 0

                      if (editingLineId === l.line_id) {
                        return (
                          <tr key={l.line_id} className="bg-blue-50/40">
                            <td className="px-4 py-2" />
                            <td className="px-4 py-2" colSpan={2}>
                              <input
                                autoFocus
                                className="w-full border border-blue-300 rounded px-2 py-1 text-sm focus:outline-none"
                                value={editLineForm.description}
                                onChange={e => setEditLineForm(f => ({ ...f, description: e.target.value }))}
                                placeholder="Description"
                              />
                            </td>
                            <td className="px-4 py-2">
                              <input
                                type="number" min="0" step="any"
                                className="w-24 border border-blue-300 rounded px-2 py-1 text-sm text-right focus:outline-none"
                                value={editLineForm.quantity}
                                onChange={e => setEditLineForm(f => ({ ...f, quantity: e.target.value }))}
                              />
                            </td>
                            <td className="px-4 py-2 text-right text-gray-400 text-xs">—</td>
                            <td className="px-4 py-2 text-gray-400 text-xs">{t("unitLabel")}</td>
                            <td className="px-4 py-2">
                              <input
                                type="number" min="0" step="any"
                                className="w-32 border border-blue-300 rounded px-2 py-1 text-sm text-right focus:outline-none"
                                value={editLineForm.fob_unit_price}
                                onChange={e => setEditLineForm(f => ({ ...f, fob_unit_price: e.target.value }))}
                              />
                            </td>
                            <td className="px-4 py-2 text-right text-gray-400 text-xs">—</td>
                            <td className="px-4 py-2 text-right font-medium text-gray-700 tabular-nums text-sm">
                              {(parseFloat(editLineForm.quantity || "0") * parseFloat(editLineForm.fob_unit_price || "0")).toLocaleString("fr", { minimumFractionDigits: 2 })}
                            </td>
                            {isDraft && <td className="px-4 py-2" />}
                            <td className="px-4 py-2">
                              <div className="flex gap-1">
                                <button
                                  onClick={saveEditLine}
                                  disabled={editLineSaving}
                                  className="px-2 py-1 bg-[#017e84] text-white text-xs rounded hover:opacity-90 disabled:opacity-40 flex items-center gap-1"
                                >
                                  <Check className="w-3 h-3" /> {editLineSaving ? "…" : "OK"}
                                </button>
                                <button
                                  onClick={() => setEditingLineId(null)}
                                  className="px-2 py-1 border border-gray-300 text-gray-600 text-xs rounded hover:bg-gray-50"
                                >
                                  <X className="w-3 h-3" />
                                </button>
                              </div>
                            </td>
                          </tr>
                        )
                      }

                      return (
                        <tr key={l.line_id} className="hover:bg-gray-50/50 group">
                          <td className="px-4 py-2.5 text-gray-300 group-hover:text-gray-400">
                            <div className="w-4 h-4 flex flex-col gap-0.5 justify-center">
                              <div className="w-full h-0.5 bg-current rounded" />
                              <div className="w-full h-0.5 bg-current rounded" />
                            </div>
                          </td>
                          <td className="px-4 py-2.5 font-medium text-[#7c3aed]">{l.description}</td>
                          <td className="px-4 py-2.5 text-gray-400 text-xs">—</td>
                          <td className="px-4 py-2.5 text-right text-gray-700">{l.quantity.toLocaleString("fr")}</td>
                          <td className="px-4 py-2.5 text-right text-gray-500">{Number(l.qty_received ?? 0).toLocaleString("fr")}</td>
                          <td className="px-4 py-2.5 text-gray-500 text-xs">{t("unitLabel")}</td>
                          <td className="px-4 py-2.5 text-right text-gray-700 tabular-nums">
                            {l.fob_unit_price.toLocaleString("fr", { minimumFractionDigits: 2 })}
                          </td>
                          <td className="px-4 py-2.5 text-right text-gray-400 text-xs">—</td>
                          <td className="px-4 py-2.5 text-right font-medium text-gray-900 tabular-nums">
                            {l.fob_total.toLocaleString("fr", { minimumFractionDigits: 2 })}
                          </td>
                          {isDraft && (
                            <td className="px-4 py-2.5">
                              <div className="space-y-1">
                                {canReceive && remainingOf(l) > 0 && (
                                  <label className="flex items-center gap-1 text-[11px] text-gray-500">
                                    À recevoir
                                    <input type="number" min="0" max={remainingOf(l)} step="any" value={receiveQty[l.line_id] ?? ""}
                                      onChange={e => setReceiveQty(prev => ({ ...prev, [l.line_id]: e.target.value }))}
                                      className="w-20 px-1.5 py-0.5 text-xs text-right border border-gray-200 rounded" data-testid="receive-qty" />
                                    <span>/ {remainingOf(l).toLocaleString("fr")}</span>
                                  </label>
                                )}
                                {isGoods(l) ? (
                                  <select
                                    value={l.warehouse_id ?? ""}
                                    onChange={e => updateWarehouse(l.line_id, e.target.value)}
                                    disabled={!canReceive}
                                    className={`w-full px-2 py-1 text-xs border rounded focus:outline-none focus:ring-1 focus:ring-blue-400 bg-white ${!l.warehouse_id ? "border-red-300 bg-red-50" : "border-gray-200"}`}
                                  >
                                    <option value="">{t("chooseWarehouse")}</option>
                                    {warehouses.filter(w => w.kind !== "direct").map(w => <option key={w.id} value={w.id}>{w.city ? `${w.name} — ${w.city}` : w.name}</option>)}
                                    {directWarehouseId && directTargets.some(d => d.product_id === l.product_id) && (
                                      <option value={directWarehouseId}>Livraison directe au client (sans passage en dépôt)</option>
                                    )}
                                  </select>
                                ) : (
                                  <span className="text-[11px] text-gray-400">Prestation : réceptionnée sans stock</span>
                                )}
                                {l.warehouse_id && l.warehouse_id === directWarehouseId && (
                                  <select value={directLine[l.line_id] ?? ""} onChange={e => setDirectLine(prev => ({ ...prev, [l.line_id]: e.target.value }))}
                                    className={`w-full px-2 py-1 text-xs border rounded bg-white ${directLine[l.line_id] ? "border-gray-200" : "border-red-300 bg-red-50"}`}>
                                    <option value="">Ligne de facture du client…</option>
                                    {directTargets.filter(d => d.product_id === l.product_id).map(d => <option key={d.invoice_line_id} value={d.invoice_line_id}>{d.label} (reste {d.remaining.toLocaleString("fr")})</option>)}
                                  </select>
                                )}
                              </div>
                            </td>
                          )}
                          <td className="px-4 py-2.5">
                            {canModify && !isReceived && (
                              <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                                <button
                                  onClick={() => startEditLine(l)}
                                  className="p-1 rounded hover:bg-gray-200 text-gray-400 hover:text-gray-700 transition"
                                  title="Modifier"
                                >
                                  <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15.232 5.232l3.536 3.536M9 13l-4 1 1-4 9.293-9.293a1 1 0 011.414 0l2.586 2.586a1 1 0 010 1.414L9 13z" /></svg>
                                </button>
                                <button
                                  onClick={() => deleteLine(l.line_id)}
                                  className="p-1 rounded hover:bg-red-100 text-gray-400 hover:text-red-500 transition"
                                  title="Supprimer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            )}
                          </td>
                        </tr>
                      )
                    })}

                    {/* Nouvelle ligne */}
                    {addingLine && (
                      <tr className="bg-green-50/40">
                        <td className="px-4 py-2" />
                        <td className="px-4 py-2" colSpan={2}>
                          <input
                            autoFocus
                            className="w-full border border-green-300 rounded px-2 py-1 text-sm focus:outline-none"
                            value={newLine.description}
                            onChange={e => setNewLine(f => ({ ...f, description: e.target.value }))}
                            placeholder="Description du produit"
                          />
                        </td>
                        <td className="px-4 py-2">
                          <input
                            type="number" min="0" step="any"
                            className="w-24 border border-green-300 rounded px-2 py-1 text-sm text-right focus:outline-none"
                            value={newLine.quantity}
                            onChange={e => setNewLine(f => ({ ...f, quantity: e.target.value }))}
                            placeholder="Qté"
                          />
                        </td>
                        <td className="px-4 py-2 text-gray-400 text-xs text-right">—</td>
                        <td className="px-4 py-2 text-gray-400 text-xs">{t("unitLabel")}</td>
                        <td className="px-4 py-2">
                          <input
                            type="number" min="0" step="any"
                            className="w-32 border border-green-300 rounded px-2 py-1 text-sm text-right focus:outline-none"
                            value={newLine.fob_unit_price}
                            onChange={e => setNewLine(f => ({ ...f, fob_unit_price: e.target.value }))}
                            placeholder="Prix unitaire"
                          />
                        </td>
                        <td className="px-4 py-2 text-gray-400 text-xs text-right">—</td>
                        <td className="px-4 py-2 text-right font-medium text-gray-700 tabular-nums text-sm">
                          {newLine.quantity && newLine.fob_unit_price
                            ? (parseFloat(newLine.quantity) * parseFloat(newLine.fob_unit_price)).toLocaleString("fr", { minimumFractionDigits: 2 })
                            : "—"}
                        </td>
                        {isDraft && <td className="px-4 py-2 text-xs text-gray-400">assigné après</td>}
                        <td className="px-4 py-2">
                          <div className="flex gap-1">
                            <button
                              onClick={addLine}
                              disabled={addLineSaving || !newLine.description || !newLine.quantity || !newLine.fob_unit_price}
                              className="px-2 py-1 bg-green-600 text-white text-xs rounded hover:opacity-90 disabled:opacity-40 flex items-center gap-1"
                            >
                              <Check className="w-3 h-3" /> {addLineSaving ? "…" : "Ajouter"}
                            </button>
                            <button
                              onClick={() => { setAddingLine(false); setNewLine({ description: "", quantity: "", fob_unit_price: "" }) }}
                              className="px-2 py-1 border border-gray-300 text-gray-600 text-xs rounded hover:bg-gray-50"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>

                </div>
                {/* Add links */}
                {canModify && !isReceived && (
                  <div className="px-4 py-3 flex items-center gap-4 text-xs border-t border-gray-100">
                    <button
                      onClick={() => { setAddingLine(true); setEditingLineId(null) }}
                      className="text-[#7c3aed] hover:underline font-medium flex items-center gap-1"
                    >
                      <Plus className="w-3 h-3" /> {t("addProduct")}
                    </button>
                  </div>
                )}

                {/* Notes + Totals */}
                <div className="flex border-t border-gray-100">
                  <div className="flex-1 p-4">
                    <p className="text-[11px] font-medium text-gray-500 mb-1">Commentaires destinés au fournisseur (imprimés)</p>
                    {canEditPrintedTerms ? (
                      <>
                        <textarea
                          value={printedTerms}
                          onChange={e => { setPrintedTerms(e.target.value); setPrintedTermsFeedback(null) }}
                          placeholder={t("termsPlaceholder")}
                          maxLength={4000}
                          className="w-full h-16 text-xs text-gray-700 resize-none border border-gray-100 rounded px-2 py-1 focus:outline-none focus:border-[#7c3aed] placeholder:text-gray-300 bg-transparent"
                        />
                        <div className="flex items-center gap-3 mt-1">
                          {printedTerms !== savedPrintedTerms && (
                            <button
                              onClick={savePrintedTerms}
                              disabled={printedTermsSaving}
                              className="text-xs px-2.5 py-1 rounded bg-[#7c3aed] text-white hover:bg-[#6d28d9] disabled:opacity-50"
                            >
                              {printedTermsSaving ? "Enregistrement..." : "Enregistrer"}
                            </button>
                          )}
                          {printedTermsFeedback && (
                            <span className={`text-xs ${printedTermsFeedback.ok ? "text-green-600" : "text-red-600"}`}>{printedTermsFeedback.text}</span>
                          )}
                        </div>
                      </>
                    ) : (
                      <p className="text-xs text-gray-500 whitespace-pre-line">{savedPrintedTerms || "—"}</p>
                    )}
                  </div>
                  <div className="w-64 p-4 border-l border-gray-100 space-y-2 text-xs">
                    {order.global_discount_pct > 0 && (
                      <div className="flex justify-between text-gray-500">
                        <span>{t("discount")} ({order.global_discount_pct}%)</span>
                        <span className="text-red-500">−{formatCurrency(discountAmt, cur)}</span>
                      </div>
                    )}
                    {totalCosts > 0 && (
                      <div className="flex justify-between text-gray-500">
                        <span>{t("additionalCosts")}</span>
                        <span className="text-amber-600">+{formatCurrency(totalCosts, cur)}</span>
                      </div>
                    )}
                    <div className="flex justify-between text-gray-600 font-medium border-t border-gray-100 pt-2">
                      <span>{t("amountExclTax")} :</span>
                      <span className="tabular-nums">{formatCurrency(totalFOB, cur)}</span>
                    </div>
                    <div className="flex justify-between text-gray-900 font-bold text-sm">
                      <span>{t("total")} :</span>
                      <span className="tabular-nums">{formatCurrency(totalLanded, cur)}</span>
                    </div>
                    {showGNF && rateToGNF && (
                      <div className="flex justify-between text-xs text-gray-400 border-t border-gray-100 pt-1">
                        <span>≈ GNF</span>
                        <span>{formatCurrency(Math.round(totalLanded * rateToGNF), "GNF")}</span>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* Infos complémentaires (projet, commission, T&C, prêt) */}
            {(order.project_code || order.commission_client != null || order.terms_conditions || order.pret_montant != null) && tab === "produits" && (
              <div className="bg-white border border-gray-200 rounded-lg p-4 mb-4 grid grid-cols-2 gap-4 text-sm">
                {order.project_code && (
                  <div><p className="text-xs text-gray-400">Projet</p><p className="font-medium text-gray-800">{order.project_code}</p></div>
                )}
                {order.commission_client != null && (
                  <div><p className="text-xs text-gray-400">Commission client</p><p className="font-medium text-gray-800">{order.commission_client}%</p></div>
                )}
                {order.terms_conditions && (
                  <div className="col-span-2"><p className="text-xs text-gray-400 mb-1">Terms & Conditions</p><p className="text-gray-700 whitespace-pre-line text-xs">{order.terms_conditions}</p></div>
                )}
                {order.pret_montant != null && (
                  <div className="col-span-2 bg-amber-50 rounded-lg p-3">
                    <p className="text-xs font-semibold text-amber-700 mb-1">Prêt inter-entités</p>
                    <div className="flex gap-6 text-xs text-gray-700">
                      <span><span className="text-gray-400">Montant : </span>{order.pret_montant.toLocaleString("fr")} {order.pret_devise}</span>
                      {order.pret_entite && <span><span className="text-gray-400">Entité : </span>{order.pret_entite}</span>}
                      {order.pret_echeance && <span><span className="text-gray-400">Échéance : </span>{order.pret_echeance}</span>}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Tab: Réceptions */}
            {tab === "receptions" && (
              <div className="bg-white border border-t-0 border-gray-200 rounded-b-lg p-5 mb-4">
                {receptions.length === 0 ? (
                  <p className="text-sm text-gray-400 text-center py-8">Aucun bon de réception — réceptionnez la commande pour en créer un.</p>
                ) : (
                  <div className="space-y-4">
                    {receptions.map(rec => (
                      <div key={rec.id} className="border border-gray-200 rounded-lg overflow-hidden">
                        <div className="flex items-center justify-between px-4 py-3 bg-gray-50 border-b border-gray-200">
                          <div className="flex items-center gap-3">
                            <Package className="w-4 h-4 text-emerald-600" />
                            <span className="font-semibold text-gray-800 text-sm">{rec.number}</span>
                            <span className="text-xs text-gray-400">{formatDate(rec.received_at, locale)}</span>
                          </div>
                          {canCreateSupplierInvoice && <button
                            onClick={() => {
                              const params = new URLSearchParams({
                                order_id: order.id,
                                reception_id: rec.id,
                                supplier: order.supplier_name,
                                currency: order.currency,
                                reference: rec.number,
                              })
                              router.push(`/${locale}/comptabilite/factures-fournisseurs/nouveau?${params.toString()}`)
                            }}
                            className="px-3 py-1.5 text-xs font-semibold rounded bg-[#017e84] text-white hover:opacity-90 transition flex items-center gap-1.5"
                          >
                            <FileText className="w-3.5 h-3.5" /> Créer facture fournisseur
                          </button>}
                        </div>
                        <table className="w-full text-xs">
                          <thead>
                            <tr className="text-gray-400 border-b border-gray-100 bg-white">
                              <th className="text-left px-4 py-2">Produit</th>
                              <th className="text-right px-4 py-2">Qté reçue</th>
                              <th className="text-right px-4 py-2">Prix revient/u</th>
                              <th className="text-left px-4 py-2">Entrepôt</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-gray-50">
                            {rec.purchase_reception_lines.map(l => {
                              const wh = warehouses.find(w => w.id === l.warehouse_id)
                              return (
                                <tr key={l.id} className="hover:bg-gray-50/50">
                                  <td className="px-4 py-2.5 font-medium text-gray-800">{l.description}</td>
                                  <td className="px-4 py-2.5 text-right text-gray-700 tabular-nums">{l.quantity.toLocaleString("fr")}</td>
                                  <td className="px-4 py-2.5 text-right text-blue-700 font-semibold tabular-nums">{formatCurrency(l.unit_price, cur)}</td>
                                  <td className="px-4 py-2.5 text-gray-500">{wh ? (wh.city ? `${wh.name} — ${wh.city}` : wh.name) : "—"}</td>
                                </tr>
                              )
                            })}
                          </tbody>
                        </table>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Tab: Autres informations */}
            {tab === "autres" && (
              <div className="bg-white border border-t-0 border-gray-200 rounded-b-lg p-5 mb-4 space-y-6">
                {/* Incoterm details */}
                <div>
                  <h3 className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-3">{t("incotermConditions")} {order.incoterm}</h3>
                  <div className="space-y-2 max-w-sm">
                    <div className="flex justify-between text-sm">
                      <span className="text-gray-500">{t("goodsSubtotal")}</span>
                      <span className="font-medium">{formatCurrency(totalFOB, cur)}</span>
                    </div>
                    {order.freight_cost > 0 && (
                      <div className="flex justify-between text-sm">
                        <span className="text-gray-500">+ {t("seaFreight")}</span>
                        <span className="font-medium">{formatCurrency(order.freight_cost, cur)}</span>
                      </div>
                    )}
                    {order.insurance_cost > 0 && (
                      <div className="flex justify-between text-sm">
                        <span className="text-gray-500">+ {t("seaInsurance")}</span>
                        <span className="font-medium">{formatCurrency(order.insurance_cost, cur)}</span>
                      </div>
                    )}
                  </div>
                </div>

                {/* Frais annexes */}
                <div>
                  <h3 className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-3">{t("additionalCostsTitle")}</h3>
                  <div className="space-y-2">
                    {costs.map(c => (
                      <div key={c.id} className="flex items-center justify-between py-2 px-3 rounded bg-gray-50">
                        <div>
                          <span className="text-sm font-medium text-gray-800">{c.label}</span>
                          <span className="ml-2 text-xs text-gray-400">{costTypeLabel[c.type]}</span>
                        </div>
                        <div className="flex items-center gap-3">
                          <span className="text-sm font-semibold text-amber-700">{formatCurrency(c.amount, c.currency as "USD" | "GNF" | "EUR")}</span>
                          {canModify && isDraft && (
                            <button onClick={() => removeCost(c.id)} className="text-gray-300 hover:text-red-400">
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                    {costs.length === 0 && <p className="text-sm text-gray-400 text-center py-3">{t("noCostsAdded")}</p>}
                  </div>

                  {canModify && isDraft && (
                    <div className="mt-3 pt-3 border-t border-gray-100">
                      <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-2 items-end">
                        <Select
                          label={t("type")}
                          value={newCost.type}
                          onChange={e => setNewCost(f => ({ ...f, type: e.target.value, label: costTypeLabel[e.target.value] ?? e.target.value }))}
                          options={Object.entries(costTypeLabel).map(([v, l]) => ({ value: v, label: l }))}
                        />
                        <Input label={t("labelField")} value={newCost.label} onChange={e => setNewCost(f => ({ ...f, label: e.target.value }))} />
                        <Input label={t("amount")} type="number" min="0" step="any" value={newCost.amount} onChange={e => setNewCost(f => ({ ...f, amount: e.target.value }))} />
                        <button
                          onClick={addCost}
                          disabled={!newCost.amount}
                          className="px-3 py-2 text-xs font-medium bg-blue-600 text-white rounded hover:bg-blue-500 transition disabled:opacity-40 flex items-center gap-1.5 justify-center"
                        >
                          <Plus className="w-3.5 h-3.5" /> {t("add")}
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                {/* Prix de revient par ligne */}
                {lines.length > 0 && (
                  <div>
                    <h3 className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-3">{t("landedCostPerProduct")}</h3>
                    <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="text-gray-400 border-b border-gray-100">
                          <th className="text-left py-2">{t("colProduct")}</th>
                          <th className="text-right py-2">FOB/u</th>
                          <th className="text-right py-2 text-amber-600">{t("allocatedCosts")}</th>
                          <th className="text-right py-2 text-blue-700">{t("landedUnitPrice")} ({cur})</th>
                          {showGNF && <th className="text-right py-2 text-emerald-700">{t("landedUnitPrice")} (GNF)</th>}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-50">
                        {lines.map(l => {
                          const orderFOBTotal = lines.reduce((s, x) => s + x.fob_total, 0)
                          const totalExtra = landedCosts.reduce((s, c) => s + c.amount, 0)
                          const lineDiscount = orderFOBTotal > 0 ? (orderFOBTotal * (order.global_discount_pct / 100)) * (l.fob_total / orderFOBTotal) : 0
                          const lineFOBNet = l.fob_total - lineDiscount
                          const allocated = orderFOBTotal > 0 ? totalExtra * (l.fob_total / orderFOBTotal) : 0
                          const landedUnit = l.quantity > 0 ? (lineFOBNet + allocated) / l.quantity : 0
                          return (
                            <tr key={l.line_id} className="py-2">
                              <td className="py-2 text-gray-700">{l.description}</td>
                              <td className="py-2 text-right text-gray-600">{formatCurrency(l.fob_unit_price, cur)}</td>
                              <td className="py-2 text-right text-amber-600">+{formatCurrency(allocated / l.quantity, cur)}</td>
                              <td className="py-2 text-right font-bold text-blue-700">{formatCurrency(landedUnit, cur)}</td>
                              {showGNF && rateToGNF && (
                                <td className="py-2 text-right font-bold text-emerald-700">{formatCurrency(Math.round(landedUnit * rateToGNF), "GNF")}</td>
                              )}
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                    </div>
                    {excludedCosts > 0 && (
                      <p className="mt-2 text-xs text-gray-500">Assurance et avance de TVA ({formatCurrency(excludedCosts, cur)}) : payées, mais exclues du prix de revient et du coût moyen (position du comptable).</p>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Right: Chatter */}
        <div className="w-80 bg-white border-l border-gray-200 flex flex-col overflow-hidden flex-shrink-0">
          {/* Internal note input (A4): saved on the order, visible to the team, no e-mail sent */}
          <div className="p-4 border-b border-gray-100">
            {canModify ? (
              <>
                <p className="text-[10px] font-semibold text-gray-500 uppercase tracking-wide mb-1">Commentaires internes (non imprimés)</p>
                <textarea
                  ref={noteInputRef}
                  value={chatMsg}
                  onChange={e => { setChatMsg(e.target.value); if (noteFeedback) setNoteFeedback(null) }}
                  placeholder="Ajouter une note interne (visible par l'équipe, aucun e-mail envoyé)…"
                  maxLength={4000}
                  className="w-full h-20 text-xs border border-gray-200 rounded p-2.5 resize-none focus:outline-none focus:ring-1 focus:ring-purple-400 placeholder:text-gray-300"
                />
              </>
            ) : (
              <p className="text-[11px] text-gray-400 italic">Vous n&apos;avez pas le droit d&apos;ajouter des notes sur cette commande.</p>
            )}
            {noteFeedback && (
              <p className={`mt-1.5 text-[11px] px-2 py-1 rounded ${noteFeedback.ok ? "text-emerald-700 bg-emerald-50" : "text-red-600 bg-red-50"}`}>
                {noteFeedback.text}
              </p>
            )}
            <div className="mt-2 flex items-center gap-2">
              {canModify && chatMsg.trim() && (
                <button onClick={saveNote} disabled={noteSaving} className="px-3 py-1.5 text-xs font-medium bg-[#7c3aed] text-white rounded hover:bg-[#6d28d9] transition disabled:opacity-50">
                  {noteSaving ? "Enregistrement…" : "Enregistrer la note"}
                </button>
              )}
              {canAddDocument && <button
                onClick={() => fileInputRef.current?.click()}
                disabled={uploading}
                title="Joindre un fichier"
                className="p-1.5 rounded border border-gray-200 text-gray-400 hover:text-purple-600 hover:border-purple-300 transition disabled:opacity-40"
              >
                <Paperclip className={`w-4 h-4 ${uploading ? "animate-pulse" : ""}`} />
              </button>}
              <input
                ref={fileInputRef}
                type="file"
                className="hidden"
                multiple
                onChange={e => {
                  Array.from(e.target.files ?? []).forEach(uploadAttachment)
                  e.target.value = ""
                }}
              />
            </div>

            {/* Attachments list */}
            {attachments.length > 0 && (
              <div className="mt-3 space-y-1">
                {attachments.map(a => (
                  <div key={a.name} className="flex items-center gap-2 px-2 py-1.5 bg-gray-50 rounded text-xs group">
                    <Paperclip className="w-3 h-3 text-gray-400 flex-shrink-0" />
                    <span className="flex-1 truncate text-gray-700 font-medium">{a.name}</span>
                    <span className="text-gray-400 flex-shrink-0">{formatSize(a.size)}</span>
                    <a href={a.url} target="_blank" rel="noreferrer" className="text-gray-400 hover:text-blue-600 transition flex-shrink-0">
                      <Download className="w-3.5 h-3.5" />
                    </a>
                    {canDelete && <button onClick={() => deleteAttachment(a.name)} className="text-gray-300 hover:text-red-400 transition flex-shrink-0 opacity-0 group-hover:opacity-100">
                      <X className="w-3.5 h-3.5" />
                    </button>}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Activity log */}
          <div className="flex-1 overflow-y-auto p-4 space-y-4">
            {/* Internal notes, newest first */}
            {notesLoading && <p className="text-[11px] text-gray-400 text-center">Chargement des notes…</p>}
            {notesLoadError && <p className="text-[11px] text-red-600 bg-red-50 px-2 py-1 rounded">Notes non chargées : {notesLoadError}</p>}
            {notes.map(n => (
              <div key={n.id} className="flex gap-2.5">
                <div className="w-7 h-7 rounded-full bg-purple-600 flex items-center justify-center text-white text-[10px] font-bold flex-shrink-0 mt-0.5">
                  {(n.author || "?").charAt(0).toUpperCase()}
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-baseline gap-1.5 flex-wrap">
                    <span className="text-xs font-semibold text-gray-800">{n.author}</span>
                    <span className="text-[10px] text-gray-400">
                      {new Date(n.created_at).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" })}
                    </span>
                    <span className="text-[9px] uppercase tracking-wide text-purple-600 bg-purple-50 px-1 rounded">Note interne</span>
                  </div>
                  <p className="text-xs text-gray-700 mt-0.5 whitespace-pre-wrap break-words">{n.text}</p>
                </div>
              </div>
            ))}

            <div className="text-center text-[10px] text-gray-400 font-medium py-1">
              {formatDate(new Date().toISOString(), locale)}
            </div>

            {/* Auto-generated event: creation */}
            <div className="flex gap-2.5">
              <div className="w-7 h-7 rounded-full bg-green-600 flex items-center justify-center text-white text-[10px] font-bold flex-shrink-0 mt-0.5">L</div>
              <div className="flex-1 min-w-0">
                <div className="flex items-baseline gap-1.5">
                  <span className="text-xs font-semibold text-gray-800">{t("logistics")}</span>
                  <span className="text-[10px] text-gray-400">{order.order_date ? formatDate(order.order_date, locale) : "—"}</span>
                </div>
                <p className="text-xs text-gray-600 mt-0.5">{t("orderCreated")}</p>
              </div>
            </div>

            {isReceived && (
              <div className="flex gap-2.5">
                <div className="w-7 h-7 rounded-full bg-green-600 flex items-center justify-center text-white text-[10px] font-bold flex-shrink-0 mt-0.5">L</div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-baseline gap-1.5">
                    <span className="text-xs font-semibold text-gray-800">{t("logistics")}</span>
                  </div>
                  <p className="text-xs text-gray-600 mt-0.5">
                    {t("statusDraft")} <ChevronRight className="w-3 h-3 inline" /> <span className="text-[#7c3aed] font-medium">{t("statusConfirmed")}</span> <span className="text-gray-400">({t("statusLabel")})</span>
                  </p>
                </div>
              </div>
            )}

            <div className="flex gap-2.5">
              <div className="w-7 h-7 rounded-full bg-blue-500 flex items-center justify-center text-white text-[10px] font-bold flex-shrink-0 mt-0.5">
                {order.supplier_name.charAt(0).toUpperCase()}
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-baseline gap-1.5">
                  <span className="text-xs font-semibold text-gray-800">{order.supplier_name}</span>
                </div>
                <p className="text-xs text-gray-500 mt-0.5 italic">{t("newRecordCreation")}</p>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Confirmation réception de marchandises */}
      <Modal open={receiveConfirmOpen} onClose={() => setReceiveConfirmOpen(false)} title="Confirmer la réception">
        <div className="space-y-4">
          <div className="flex items-start gap-3 p-4 bg-blue-50 border border-blue-200 rounded-xl text-sm text-blue-800">
            <Truck className="w-4 h-4 flex-shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold mb-1">Entrée de stock définitive</p>
              <p>{lines.filter(l => qtyToReceive(l) > 0).length} ligne(s) seront réceptionnées (les prestations sans stock). Cette action est irréversible.</p>
            </div>
          </div>
          <div className="space-y-1 text-sm">
            {lines.filter(l => qtyToReceive(l) > 0).map(l => (
              <div key={l.line_id} className="flex justify-between py-1 border-b border-gray-50 last:border-0">
                <span className="text-gray-700">{l.description}</span>
                <span className="text-gray-500 text-xs">{qtyToReceive(l)} → {isGoods(l) ? warehouses.find(w => w.id === l.warehouse_id)?.name ?? "—" : "prestation"}</span>
              </div>
            ))}
          </div>
          <div className="flex justify-end gap-3 pt-2">
            <button onClick={() => setReceiveConfirmOpen(false)} className="px-4 py-2 text-sm border border-gray-200 rounded-lg hover:bg-gray-50">Annuler</button>
            <button onClick={doReceive} className="px-4 py-2 text-sm bg-[#017e84] text-white rounded-lg hover:bg-[#016b70] font-medium">Confirmer la réception</button>
          </div>
        </div>
      </Modal>

      {/* Print layout (hidden) */}
      <div className="print-root hidden print:block">
        <DocumentLayout
          type="bon_commande"
          number={order.number}
          date={order.order_date}
          dueDate={order.expected_date ?? undefined}
          settings={docSettings}
          recipientName={order.supplier_name}
          lines={lines.map(l => ({
            description: l.description,
            quantity: l.quantity,
            unit_price: l.fob_unit_price,
            discount: 0,
          }))}
          notes={savedPrintedTerms || undefined}
          currency={order.currency}
          locale={locale}
        />
      </div>
    </div>
  )
}
