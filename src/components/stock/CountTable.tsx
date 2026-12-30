"use client"

import type { ReactNode } from "react"
import { Search } from "lucide-react"
import { cn } from "@/lib/utils"

/** What identifies a counted product: code, full name, brand, packaging (GEG 30/12/2026) */
export interface CountProduct { productId: string; code: string | null; name: string; brand: string | null; packaging: string | null; category: string | null }
const norm = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
export const matches = (p: CountProduct, search: string, category: string) => {
  if (category && (p.category ?? "Sans catégorie") !== category) return false
  const hay = norm([p.code, p.name, p.brand, p.packaging, (p.packaging ?? "").replace(/\s/g, "")].filter(Boolean).join(" "))
  return norm(search).split(/\s+/).filter(Boolean).every(w => hay.includes(w))
}

export function CountFilters({ rows, search, category, onSearch, onCategory, children }: { rows: CountProduct[]; search: string; category: string; onSearch: (v: string) => void; onCategory: (v: string) => void; children?: ReactNode }) {
  const categories = [...new Set(rows.map(r => r.category ?? "Sans catégorie"))].sort((a, b) => a.localeCompare(b, "fr"))
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="relative flex-1 min-w-[220px]"><Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
        <input aria-label="Rechercher un produit" className="w-full pl-9 pr-3 py-2 text-sm border border-gray-200 rounded-lg bg-white" placeholder="Code, nom, marque ou conditionnement…" value={search} onChange={e => onSearch(e.target.value)} /></div>
      <select aria-label="Catégorie" className="px-3 py-2 text-sm border border-gray-200 rounded-lg bg-white max-w-full" value={category} onChange={e => onCategory(e.target.value)}>
        <option value="">Toutes les catégories</option>{categories.map(c => <option key={c} value={c}>{c}</option>)}</select>
      {children}
    </div>
  )
}

export interface CountColumn<T> { label: string; right?: boolean; cell: (r: T) => ReactNode; className?: string }
/** Table on a computer, one card per product on a phone: nothing is cut and every field stays reachable with one thumb. */
export function CountTable<T extends CountProduct>({ rows, columns, tone, empty }: { rows: T[]; columns: CountColumn<T>[]; tone?: (r: T) => string; empty: string }) {
  return (
    <div className="bg-white rounded-xl border border-gray-200 shadow-sm lg:max-h-[70vh] lg:overflow-auto">
      <table className="w-full text-sm block lg:table">
        <thead className="hidden lg:table-header-group text-xs text-gray-600"><tr>
          {["Code produit", "Produit", "Marque", "Conditionnement"].map(l => <th key={l} className="sticky top-0 z-10 bg-gray-50 text-left px-3 py-2.5 font-semibold">{l}</th>)}
          {columns.map(c => <th key={c.label} className={cn("sticky top-0 z-10 bg-gray-50 px-3 py-2.5 font-semibold", c.right ? "text-right" : "text-left")}>{c.label}</th>)}
        </tr></thead>
        <tbody className="block lg:table-row-group divide-y divide-gray-100">
          {!rows.length && <tr className="block lg:table-row"><td colSpan={4 + columns.length} className="block lg:table-cell px-4 py-10 text-center text-gray-500">{empty}</td></tr>}
          {rows.map(r => (
            <tr key={r.productId} data-testid="count-row" className={cn("block lg:table-row px-4 py-3 lg:p-0", tone?.(r))}>
              <td className="block lg:table-cell lg:px-3 lg:py-2 text-gray-600 lg:whitespace-nowrap">{r.code ?? "Sans code"}</td>
              <td className="block lg:table-cell lg:px-3 lg:py-2 font-medium text-gray-900">{r.name}</td>
              <td className="inline-block lg:table-cell lg:px-3 lg:py-2 text-gray-600 mr-3 lg:mr-0">{r.brand ?? <span className="text-gray-400 whitespace-nowrap">Sans marque</span>}</td>
              <td className="inline-block lg:table-cell lg:px-3 lg:py-2 text-gray-600">{r.packaging ?? <span className="text-gray-400"><span className="lg:hidden">Conditionnement non renseigné</span><span className="hidden lg:inline">Non renseigné</span></span>}</td>
              {columns.map(c => <td key={c.label} className={cn("flex items-center justify-between gap-3 mt-2 lg:mt-0 lg:table-cell lg:px-3 lg:py-2", c.right && "lg:text-right tabular-nums", c.className)}>
                <span className="lg:hidden text-xs text-gray-500 flex-shrink-0">{c.label}</span>{c.cell(r)}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export const countInput = "w-28 px-2 py-1.5 border border-gray-300 rounded text-right bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
export const noteInput = "w-full lg:min-w-[180px] px-2 py-1.5 border border-gray-300 rounded bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
export const Gap = ({ value }: { value: number | null }) => <span className={cn("font-semibold tabular-nums", value ? (value > 0 ? "text-emerald-700" : "text-red-700") : "text-gray-400 font-normal")}>
  {value == null ? "-" : value === 0 ? "0" : `${value > 0 ? "+" : ""}${value.toLocaleString("fr", { maximumFractionDigits: 3 })}`}</span>
