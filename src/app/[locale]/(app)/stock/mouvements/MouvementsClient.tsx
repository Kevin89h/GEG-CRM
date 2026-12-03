"use client"

import Link from "next/link"
import { useParams } from "next/navigation"
import { useTranslations } from "next-intl"
import { Plus, ArrowDownToLine, ArrowUpFromLine, ArrowLeftRight, SlidersHorizontal, Package, AlertTriangle, Skull, Trash2 } from "lucide-react"
import { Badge } from "@/components/ui/Badge"
import { formatDate } from "@/lib/utils"

type MoveType = "in" | "out" | "transfer" | "adjustment" | "damaged" | "lost" | "destroyed"

interface MoveRow {
  id: string
  type: MoveType
  quantity: number
  created_at: string
  notes: string | null
  reference?: string | null
  created_by: string | null
  product: { id: string; name: string; reference: string | null; unit: { name: string } | null } | null
  from_warehouse: { id: string; name: string } | null
  to_warehouse: { id: string; name: string } | null
}

interface Props { moves: MoveRow[]; total: number; page: number; pageSize: number; type: string | null }

const typeConfig: Record<MoveType, { icon: React.ElementType; badge: "green" | "blue" | "purple" | "gray" | "yellow" | "red" }> = {
  in:         { icon: ArrowDownToLine,  badge: "green" },
  out:        { icon: ArrowUpFromLine,  badge: "blue" },
  transfer:   { icon: ArrowLeftRight,   badge: "purple" },
  adjustment: { icon: SlidersHorizontal,badge: "gray" },
  damaged:    { icon: AlertTriangle,    badge: "yellow" },
  lost:       { icon: Skull,            badge: "red" },
  destroyed:  { icon: Trash2,           badge: "red" },
}

const ALL_TYPES = Object.keys(typeConfig) as MoveType[]

export default function MouvementsClient({ moves, total, page, pageSize, type }: Props) {
  const { locale } = useParams<{ locale: string }>()
  const t = useTranslations("mouvements")
  const filterType = (type ?? "all") as MoveType | "all"
  const pages = Math.max(1, Math.ceil(total / pageSize))
  const href = (tp: string | null, p = 1) => `/${locale}/stock/mouvements?${new URLSearchParams({ ...(tp ? { type: tp } : {}), ...(p > 1 ? { page: String(p) } : {}) })}`

  const typeLabels: Record<MoveType, string> = {
    in:         t("typeIn"),
    out:        t("typeOut"),
    transfer:   t("typeTransfer"),
    adjustment: t("typeAdjustment"),
    damaged:    t("typeDamaged"),
    lost:       t("typeLost"),
    destroyed:  t("typeDestroyed"),
  }

  const filtered = moves

  return (
    <div>
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">{t("pageTitle")}</h1>
          <p className="text-gray-500 text-sm mt-0.5">{total.toLocaleString("fr")} {total !== 1 ? t("mouvementsPlural") : t("mouvementSingular")}{pages > 1 ? ` — page ${page} / ${pages}` : ""}</p>
        </div>
        <Link
          href={`/${locale}/stock/mouvements/nouveau`}
          className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-500 transition"
        >
          <Plus className="w-4 h-4" />
          {t("newMouvement")}
        </Link>
      </div>

      {/* Type filters */}
      <div className="flex gap-2 mb-6 flex-wrap">
        <Link
          href={href(null)}
          className={`px-3 py-2 text-xs rounded-lg font-medium transition ${filterType === "all" ? "bg-blue-600 text-white" : "bg-white border border-gray-200 text-gray-600 hover:bg-gray-50"}`}
        >
          {t("filterAll")}
        </Link>
        {ALL_TYPES.map(type => (
          <Link
            key={type}
            href={href(type)}
            className={`px-3 py-2 text-xs rounded-lg font-medium transition ${filterType === type ? "bg-blue-600 text-white" : "bg-white border border-gray-200 text-gray-600 hover:bg-gray-50"}`}
          >
            {typeLabels[type]}
          </Link>
        ))}
      </div>

      {filtered.length === 0 ? (
        <div className="text-center py-16 text-gray-400">
          <Package className="w-10 h-10 mx-auto mb-3 opacity-30" />
          <p>{t("emptyState")}</p>
        </div>
      ) : (
        <div className="bg-white rounded-xl border border-gray-100 shadow-sm overflow-hidden">
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-gray-50 border-b border-gray-100">
                <th className="text-left px-4 py-3 font-medium text-gray-600">{t("colDate")}</th>
                <th className="text-left px-4 py-3 font-medium text-gray-600">{t("colType")}</th>
                <th className="text-left px-4 py-3 font-medium text-gray-600">{t("colProduct")}</th>
                <th className="text-right px-4 py-3 font-medium text-gray-600">{t("colQty")}</th>
                <th className="text-left px-4 py-3 font-medium text-gray-600">{t("colFrom")}</th>
                <th className="text-left px-4 py-3 font-medium text-gray-600">{t("colTo")}</th>
                <th className="text-left px-4 py-3 font-medium text-gray-600">{t("colNote")}</th>
                <th className="text-left px-4 py-3 font-medium text-gray-600">Créé par</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-50">
              {filtered.map(m => {
                const cfg = typeConfig[m.type]
                const Icon = cfg.icon
                return (
                  <tr key={m.id} className="hover:bg-blue-50/30 transition-colors">
                    <td className="px-4 py-3 text-gray-500 text-xs whitespace-nowrap">
                      {formatDate(m.created_at, locale)}
                    </td>
                    <td className="px-4 py-3">
                      <Badge variant={cfg.badge}>
                        <Icon className="w-3 h-3 inline-block mr-1" />
                        {typeLabels[m.type]}
                      </Badge>
                    </td>
                    <td className="px-4 py-3">
                      <span className="font-medium text-gray-900">{m.product?.name ?? "—"}</span>
                      {m.product?.reference && (
                        <span className="ml-2 font-mono text-xs text-gray-400">{m.product.reference}</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right font-semibold text-gray-900">
                      {m.quantity.toLocaleString("fr")}
                      {m.product?.unit && <span className="text-gray-400 font-normal ml-1 text-xs">{m.product.unit.name}</span>}
                    </td>
                    <td className="px-4 py-3 text-gray-600">{m.from_warehouse?.name ?? "—"}</td>
                    <td className="px-4 py-3 text-gray-600">{m.to_warehouse?.name ?? "—"}</td>
                    <td className="px-4 py-3 text-gray-500 max-w-[200px] truncate" title={m.notes ?? ""}>{m.reference ? <span className="font-mono text-xs text-gray-700 mr-1">{m.reference}</span> : null}{m.notes ?? (m.reference ? "" : "—")}</td>
                    <td className="px-4 py-3 text-gray-500 text-xs whitespace-nowrap">
                      {m.created_by ? m.created_by.split("@")[0] : "—"}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          {pages > 1 && (
            <div className="flex items-center justify-between px-4 py-3 border-t border-gray-100 text-sm">
              {page > 1 ? <Link className="text-blue-700 hover:underline" href={href(type, page - 1)}>← Plus récents</Link> : <span />}
              <span className="text-gray-500">Page {page} / {pages}</span>
              {page < pages ? <Link className="text-blue-700 hover:underline" href={href(type, page + 1)}>Plus anciens →</Link> : <span />}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
