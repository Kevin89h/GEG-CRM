"use client"

import { useState, useMemo } from "react"
import Link from "next/link"
import { useParams } from "next/navigation"
import { useTranslations } from "next-intl"
import {
  Plus, Search, ChevronLeft, ChevronRight, LayoutList, LayoutGrid,
  FileText, Clock, Download, Ban,
} from "lucide-react"
import { formatCurrency, formatDate } from "@/lib/utils"
import { exportToXls } from "@/lib/exportXls"
import { usePerms } from "@/components/PermissionsProvider"

interface Order {
  id: string
  number: string
  status: string
  currency: string
  account_id: string | null
  created_at: string
  total_ht: number
  salesperson_id: string | null
  client_name: string
  salesperson_name: string
}

interface Props {
  orders: Order[]
  schema?: string
}

type Tab = "all" | "draft" | "confirmed" | "cancelled"

export default function DevisClient({ orders, schema }: Props) {
  const params = useParams()
  const locale = params.locale as string
  const t = useTranslations("devis")
  const { can } = usePerms()
  // Selection only serves the bulk cancel: shown with "devis.annuler" (D2)
  const canBulkCancel = can("devis.annuler")

  const STATUS_CONFIG: Record<string, { label: string; bg: string; text: string; dot: string }> = {
    draft:     { label: t("statusDraft"),     bg: "bg-gray-50",    text: "text-gray-600",    dot: "bg-gray-400" },
    confirmed: { label: t("statusConfirmed"), bg: "bg-green-50",   text: "text-green-700",   dot: "bg-green-500" },
    invoiced:  { label: t("statusInvoiced"),  bg: "bg-purple-50",  text: "text-purple-700",  dot: "bg-purple-500" },
    cancelled: { label: t("statusCancelled"), bg: "bg-red-50",     text: "text-red-700",     dot: "bg-red-400" },
  }

  const [tab, setTab] = useState<Tab>("all")
  const [search, setSearch] = useState("")
  const [page, setPage] = useState(1)
  const pageSize = 20
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [bulkCancelLoading, setBulkCancelLoading] = useState(false)

  function toggleSelect(id: string) {
    setSelected(prev => {
      const next = new Set(prev)
      next.has(id) ? next.delete(id) : next.add(id)
      return next
    })
  }

  function toggleAll() {
    if (selected.size === paged.length && paged.length > 0) {
      setSelected(new Set())
    } else {
      setSelected(new Set(paged.map(o => o.id)))
    }
  }

  async function submitBulkCancel() {
    if (!window.confirm(`Annuler ${selected.size} devis${selected.size > 1 ? "" : ""} ? Les devis déjà facturés ne seront pas modifiés.`)) return
    setBulkCancelLoading(true)
    const res = await fetch("/api/devis/bulk-cancel", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ devis_ids: Array.from(selected) }),
    })
    setBulkCancelLoading(false)
    if (res.ok) {
      const json = await res.json().catch(() => ({}))
      if (json.skipped?.length) alert(`${json.count} devis annulé(s). Non annulés car déjà facturés ou annulés : ${json.skipped.join(", ")}`)
      setSelected(new Set()); window.location.reload()
    }
    else { const json = await res.json(); alert(json.error ?? "Erreur lors de l'annulation") }
  }

  const drafts     = orders.filter(o => o.status === "draft")
  const confirmed  = orders.filter(o => o.status === "confirmed")
  const invoiced   = orders.filter(o => o.status === "invoiced")
  const cancelled  = orders.filter(o => o.status === "cancelled")
  const current    = orders.filter(o => o.status !== "cancelled")
  const toInvoice  = confirmed  // confirmed but not yet invoiced

  const stats = useMemo(() => ({
    devis:        drafts.length,
    bonCommande:  confirmed.length,
    aFacturer:    toInvoice.length,
    annule:       cancelled.length,
    pipeline:     confirmed.reduce((s, o) => s + o.total_ht, 0),
    pipelineCur:  confirmed[0]?.currency ?? "GNF",
  }), [orders])

  const displayed = useMemo(() => {
    let base = tab === "draft" ? drafts : tab === "confirmed" ? confirmed : tab === "cancelled" ? cancelled : current
    if (search) {
      const q = search.toLowerCase()
      base = base.filter(o =>
        o.number.toLowerCase().includes(q) ||
        o.client_name.toLowerCase().includes(q)
      )
    }
    return base
  }, [tab, search, orders, drafts, confirmed])

  const totalPages = Math.max(1, Math.ceil(displayed.length / pageSize))
  const paged = displayed.slice((page - 1) * pageSize, page * pageSize)
  function goPage(n: number) { setPage(Math.min(Math.max(1, n), totalPages)) }

  const TABS: { key: Tab; label: string; count: number }[] = [
    { key: "all",       label: t("tabAll"),       count: current.length },
    { key: "draft",     label: t("tabDraft"),     count: drafts.length },
    { key: "confirmed", label: t("tabConfirmed"), count: confirmed.length },
    { key: "cancelled", label: t("statAnnule"),   count: cancelled.length },
  ]

  return (
    <div className="-m-6 min-h-screen bg-gray-50/50">
      {/* Bulk action bar */}
      {canBulkCancel && selected.size > 0 && (
        <div className="bg-blue-600 text-white px-6 py-2.5 flex items-center gap-3 text-sm">
          <span className="font-medium">{selected.size} sélectionné{selected.size > 1 ? "s" : ""}</span>
          <button
            onClick={submitBulkCancel}
            disabled={bulkCancelLoading}
            className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-red-600 text-white rounded-lg hover:bg-red-700 transition disabled:opacity-50"
          >
            <Ban className="w-3.5 h-3.5" /> {bulkCancelLoading ? "En cours…" : "Annuler"}
          </button>
          <button onClick={() => setSelected(new Set())} className="ml-auto text-blue-200 hover:text-white text-xs">
            Désélectionner tout
          </button>
        </div>
      )}

      {/* Top toolbar */}
      <div className="bg-white border-b border-gray-200 px-6 py-3 flex items-center gap-3">
        {can("devis.creer") && (
          <Link
            href={`/${locale}/ventes/devis/nouveau`}
            className="flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium rounded bg-[#7c3aed] text-white hover:bg-[#6d28d9] transition"
          >
            <Plus className="w-3.5 h-3.5" /> {t("new")}
          </Link>
        )}
        <button
          onClick={() => exportToXls(displayed.map(o => ({
            "Numéro": o.number,
            "Client": o.client_name,
            "Commercial": o.salesperson_name,
            "Statut": o.status,
            "Date": o.created_at?.slice(0, 10) ?? "",
            "Total HT": o.total_ht,
            "Devise": o.currency,
          })), "devis")}
          className="flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium rounded border border-gray-200 text-gray-600 hover:bg-gray-50 transition"
        >
          <Download className="w-3.5 h-3.5" /> Export XLS
        </button>

        {/* Tabs */}
        <div className="flex items-center gap-1 ml-2">
          {TABS.map(x => (
            <button
              key={x.key}
              onClick={() => { setTab(x.key); setPage(1) }}
              className={`px-3 py-1.5 text-sm rounded transition font-medium ${
                x.key === tab
                  ? "bg-gray-100 text-gray-900"
                  : "text-gray-500 hover:text-gray-700 hover:bg-gray-50"
              }`}
            >
              {x.label}
              <span className="ml-1.5 text-xs text-gray-400">({x.count})</span>
            </button>
          ))}
        </div>

        {/* Search */}
        <div className="relative ml-auto">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-gray-400" />
          <input
            value={search}
            onChange={e => { setSearch(e.target.value); setPage(1) }}
            placeholder={t("searchPlaceholder")}
            className="pl-8 pr-3 py-1.5 text-sm border border-gray-200 rounded bg-white focus:outline-none focus:ring-1 focus:ring-blue-400 w-60"
          />
        </div>

        {/* Pagination */}
        <div className="flex items-center gap-1 text-xs text-gray-500">
          <span>{(page - 1) * pageSize + 1}-{Math.min(page * pageSize, displayed.length)} / {displayed.length}</span>
          <button onClick={() => goPage(page - 1)} disabled={page === 1} className="p-1 rounded hover:bg-gray-100 disabled:opacity-30">
            <ChevronLeft className="w-4 h-4" />
          </button>
          <button onClick={() => goPage(page + 1)} disabled={page === totalPages} className="p-1 rounded hover:bg-gray-100 disabled:opacity-30">
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>

        <div className="flex items-center gap-0.5 border border-gray-200 rounded p-0.5">
          <button className="p-1.5 rounded bg-gray-100 text-gray-700"><LayoutList className="w-3.5 h-3.5" /></button>
          <button className="p-1.5 rounded text-gray-400 hover:bg-gray-50"><LayoutGrid className="w-3.5 h-3.5" /></button>
        </div>
      </div>

      {/* Stats bar */}
      <div className="bg-white border-b border-gray-200 px-6 py-3">
        <div className="flex items-stretch gap-px">
          {[
            { label: t("statDevis"),       value: stats.devis,       color: stats.devis > 0 ? "text-blue-600" : "text-gray-300",   bg: stats.devis > 0 ? "bg-blue-50" : "" },
            { label: t("statBonCommande"), value: stats.bonCommande, color: stats.bonCommande > 0 ? "text-green-600" : "text-gray-300", bg: stats.bonCommande > 0 ? "bg-green-50" : "" },
            { label: t("statAFacturer"),   value: stats.aFacturer,   color: stats.aFacturer > 0 ? "text-orange-500" : "text-gray-300", bg: stats.aFacturer > 0 ? "bg-orange-50" : "" },
            { label: t("statAnnule"),      value: stats.annule,      color: stats.annule > 0 ? "text-red-500" : "text-gray-300",   bg: "" },
          ].map(s => (
            <div key={s.label} className={`flex-1 flex flex-col items-center py-3 px-4 rounded-lg mx-1 ${s.bg}`}>
              <span className={`text-2xl font-bold tabular-nums ${s.color}`}>{s.value}</span>
              <span className="text-[11px] text-gray-400 mt-0.5 text-center">{s.label}</span>
            </div>
          ))}
          <div className="w-px bg-gray-200 mx-3" />
          <div className="flex flex-col items-end justify-center px-4">
            <span className="text-xs text-gray-400">{t("pipelineConfirmed")}</span>
            <span className="text-lg font-bold text-gray-800 tabular-nums">
              {formatCurrency(stats.pipeline, stats.pipelineCur as "GNF" | "USD" | "EUR")}
            </span>
          </div>
        </div>
      </div>

      {/* Table */}
      <div className="px-6 py-4">
        {paged.length === 0 ? (
          <div className="bg-white rounded-xl border border-gray-200 py-20 text-center text-gray-400">
            <FileText className="w-10 h-10 mx-auto mb-3 opacity-30" />
            <p className="text-sm">{t("noResults")}</p>
          </div>
        ) : (
          <div className="bg-white rounded-xl border border-gray-200 overflow-hidden shadow-sm">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-gray-50 border-b border-gray-200 text-xs text-gray-500 font-medium">
                  {canBulkCancel && (
                    <th className="w-8 px-4 py-3">
                      <input
                        type="checkbox"
                        className="rounded border-gray-300"
                        checked={paged.length > 0 && selected.size === paged.length}
                        onChange={toggleAll}
                      />
                    </th>
                  )}
                  <th className="text-left px-4 py-3">{t("colOrderNumber")}</th>
                  <th className="text-left px-4 py-3">{t("colClient")}</th>
                  <th className="text-left px-4 py-3">{t("colSalesperson")}</th>
                  <th className="text-left px-4 py-3">{t("colOrderDate")}</th>
                  <th className="text-left px-4 py-3">{t("colActivities")}</th>
                  <th className="text-right px-4 py-3">{t("colTotalHT")}</th>
                  <th className="text-left px-4 py-3">{t("colStatus")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {paged.map(o => {
                  const cfg = STATUS_CONFIG[o.status] ?? STATUS_CONFIG.draft
                  return (
                    <tr key={o.id} className="hover:bg-blue-50/20 transition-colors">
                      {canBulkCancel && (
                        <td className="px-4 py-3">
                          <input
                            type="checkbox"
                            className="rounded border-gray-300"
                            checked={selected.has(o.id)}
                            onChange={() => toggleSelect(o.id)}
                          />
                        </td>
                      )}
                      <td className="px-4 py-3">
                        <Link
                          href={`/${locale}/ventes/devis/${o.id}`}
                          className="font-mono font-semibold text-blue-600 hover:underline text-xs"
                        >
                          {o.number || "—"}
                        </Link>
                      </td>
                      <td className="px-4 py-3 font-medium text-gray-900">{o.client_name || "—"}</td>
                      <td className="px-4 py-3 text-gray-500 text-xs">{o.salesperson_name || "—"}</td>
                      <td className="px-4 py-3 text-gray-500 text-xs">{formatDate(o.created_at, locale)}</td>
                      <td className="px-4 py-3">
                        <Clock className="w-4 h-4 text-gray-300" />
                      </td>
                      <td className="px-4 py-3 text-right font-semibold text-gray-900 text-xs tabular-nums">
                        {formatCurrency(o.total_ht, o.currency as "GNF" | "USD" | "EUR")}
                      </td>
                      <td className="px-4 py-3">
                        <span className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-xs font-medium ${cfg.bg} ${cfg.text}`}>
                          <span className={`w-1.5 h-1.5 rounded-full ${cfg.dot}`} />
                          {cfg.label}
                        </span>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>

            {displayed.length > pageSize && (
              <div className="border-t border-gray-100 px-4 py-3 flex items-center justify-between text-xs text-gray-500">
                <span>{displayed.length} {t("records")}</span>
                <div className="flex items-center gap-1">
                  <button onClick={() => goPage(page - 1)} disabled={page === 1} className="px-2 py-1 rounded hover:bg-gray-100 disabled:opacity-30">
                    <ChevronLeft className="w-3.5 h-3.5" />
                  </button>
                  <span>{t("page")} {page} / {totalPages}</span>
                  <button onClick={() => goPage(page + 1)} disabled={page === totalPages} className="px-2 py-1 rounded hover:bg-gray-100 disabled:opacity-30">
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
