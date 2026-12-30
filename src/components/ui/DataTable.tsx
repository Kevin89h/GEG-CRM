"use client"

import { Fragment, useMemo, useState, useSyncExternalStore, type ReactNode } from "react"
import { ArrowDown, ArrowUp, ArrowUpDown, Columns3, Download, Filter, RotateCcw, Search } from "lucide-react"
import { exportToXls } from "@/lib/exportXls"
import { useSticky } from "@/lib/use-sticky"
import { cn } from "@/lib/utils"

/**
 * List of the stock and purchase screens: sort and filter in every column header (text, number, date, list of values),
 * combined filters, reset, filtered total, pages, and an export of exactly what is filtered. The rows given are the
 * WHOLE data set (read completely by the server), so filters never stop at the first page.
 */
export interface Column<T> {
  key: string
  label: string
  type?: "text" | "number" | "date" | "list"
  /** Value used to sort, filter and export */
  value: (row: T) => string | number | null | undefined
  render?: (row: T) => ReactNode
  align?: "left" | "right"
  /** Explanation shown on hover */
  hint?: string
  /** Sum shown under the table, on the filtered rows */
  total?: boolean
  className?: string
  /** Useful but not essential: hidden until "Toutes les colonnes" so that the main ones fit without being cut. Always searched and exported. */
  secondary?: boolean
  /** Column without filter, sort nor export (buttons) */
  action?: boolean
}
type FilterValue = { text?: string; min?: string; max?: string; list?: string[] }
interface State { sort: { key: string; dir: "asc" | "desc" } | null; filters: Record<string, FilterValue>; search: string; page: number }

const norm = (s: unknown) => String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
const active = (f?: FilterValue) => !!f && !!(f.text || f.min || f.max || f.list?.length)
const noop = () => () => {}

export function DataTable<T>({ columns: every, rows, rowKey, name, initialSort = null, initialFilters = {}, pageSize = 50, empty = "Aucune ligne", expand, initialExpanded, rowClass, toolbar, summary, searchPlaceholder = "Rechercher dans la liste…" }: {
  columns: Column<T>[]; rows: T[]; rowKey: (row: T) => string
  /** Name of the export, also used to find the filters again when coming back to the list */
  name: string
  initialSort?: State["sort"]; initialFilters?: State["filters"]; pageSize?: number; empty?: string
  expand?: (row: T) => ReactNode; initialExpanded?: string; rowClass?: (row: T) => string; toolbar?: ReactNode
  /** Block above the list, computed on the filtered rows */
  summary?: (rows: T[]) => ReactNode
  searchPlaceholder?: string
}) {
  const key = `liste:${name}`
  const start: State = { sort: initialSort, filters: initialFilters, search: "", page: 1 }
  const forced = Object.keys(initialFilters).length > 0
  // filters kept for the browser tab only: opening a sheet then coming back finds the same list
  const stored = useSyncExternalStore(noop, () => (forced ? null : sessionStorage.getItem(key)), () => null)
  const [local, setLocal] = useState<State | null>(null)
  const state = useMemo<State>(() => {
    if (local) return local
    try { return stored ? { ...start, ...JSON.parse(stored) as State } : start } catch { return start }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [local, stored])
  const [open, setOpen] = useState<string | null>(null)
  const [expanded, setExpanded] = useState<string | null>(initialExpanded ?? null)
  const set = (patch: Partial<State>) => {
    const next = { ...state, page: 1, ...patch }
    setLocal(next)
    try { sessionStorage.setItem(key, JSON.stringify(next)) } catch { /* private browsing */ }
  }
  const setFilter = (k: string, f: FilterValue) => set({ filters: { ...state.filters, [k]: f } })

  const [wide, setWide] = useSticky(`${name}/colonnes`, false), extra = every.filter(c => c.secondary).length
  // a filtered or sorted column is always visible
  const columns = every.filter(c => !c.secondary || wide || active(state.filters[c.key]) || state.sort?.key === c.key)
  const data = every.filter(c => !c.action)
  const filtered = useMemo(() => {
    const q = norm(state.search).split(/\s+/).filter(Boolean)
    const out = rows.filter(r => {
      if (q.length) {
        const hay = data.map(c => norm(c.value(r))).join(" ")
        if (!q.every(w => hay.includes(w))) return false
      }
      return data.every(c => {
        const f = state.filters[c.key]
        if (!active(f)) return true
        const v = c.value(r)
        if (f!.list?.length && !f!.list.includes(String(v ?? "-"))) return false
        if (f!.text && !norm(v).includes(norm(f!.text))) return false
        if (c.type === "number") {
          if (f!.min && !(v != null && Number(v) >= Number(f!.min))) return false
          if (f!.max && !(v != null && Number(v) <= Number(f!.max))) return false
        } else if (c.type === "date") {
          const d = String(v ?? "").slice(0, 10)
          if (f!.min && !(d && d >= f!.min)) return false
          if (f!.max && !(d && d <= f!.max)) return false
        }
        return true
      })
    })
    const c = data.find(x => x.key === state.sort?.key)
    if (c) {
      const dir = state.sort!.dir === "asc" ? 1 : -1
      out.sort((a, b) => {
        const x = c.value(a), y = c.value(b)
        if (x == null || x === "") return y == null || y === "" ? 0 : 1
        if (y == null || y === "") return -1
        return dir * (c.type === "number" ? Number(x) - Number(y) : String(x).localeCompare(String(y), "fr", { numeric: true }))
      })
    }
    return out
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, state, every])

  const pages = Math.max(1, Math.ceil(filtered.length / pageSize))
  const page = Math.min(state.page, pages)
  const shown = filtered.slice((page - 1) * pageSize, page * pageSize)
  const any = !!state.search || Object.values(state.filters).some(active)
  const totals = data.filter(c => c.total)

  return (
    <>
    {summary?.(filtered)}
    <div className="bg-white rounded-xl border border-gray-200 shadow-sm">
      <div className="flex flex-wrap items-center gap-2 px-4 py-3 border-b border-gray-100">
        <div className="relative w-full sm:w-auto">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
          <input aria-label="Rechercher" value={state.search} onChange={e => set({ search: e.target.value })} placeholder={searchPlaceholder}
            className="w-full sm:w-64 pl-8 pr-3 py-1.5 text-sm border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500" />
        </div>
        {toolbar}
        {any && (
          <button type="button" onClick={() => { set({ filters: {}, search: "" }); setOpen(null) }} className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-blue-700 rounded-lg hover:bg-blue-50">
            <RotateCcw className="w-3.5 h-3.5" /> Réinitialiser les filtres
          </button>
        )}
        <span className="ml-auto text-xs text-gray-500" data-testid="list-count">
          {any ? `${filtered.length.toLocaleString("fr")} sur ${rows.length.toLocaleString("fr")}` : `${rows.length.toLocaleString("fr")} ligne${rows.length > 1 ? "s" : ""}`}
        </span>
        {extra > 0 && <button type="button" aria-pressed={wide} onClick={() => setWide(!wide)} className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-gray-200 text-gray-600 hover:bg-gray-50">
          <Columns3 className="w-3.5 h-3.5" /> {wide ? "Colonnes principales" : `Toutes les colonnes (+${extra})`}
        </button>}
        <button type="button" disabled={!filtered.length} onClick={() => exportToXls(filtered.map(r => Object.fromEntries(data.map(c => {
          const v = c.value(r)
          return [c.label, c.type === "date" && v ? String(v).slice(0, 10) : c.type === "number" && v != null ? String(v).replace(".", ",") : v ?? ""]
        }))), name)} className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-gray-200 text-gray-600 hover:bg-gray-50 disabled:opacity-40">
          <Download className="w-3.5 h-3.5" /> Exporter la liste
        </button>
      </div>

      <p className="sm:hidden px-4 pt-2 text-xs text-gray-500">Faites glisser le tableau vers la gauche pour voir les autres colonnes.</p>
      {/* the header and the first column stay in view, and the horizontal bar stays reachable without going down the whole list */}
      <div className="overflow-auto min-h-[220px] lg:max-h-[72vh]">
        <table className="w-full text-[13px]">
          <thead>
            <tr className="bg-gray-50 border-b border-gray-200 text-xs text-gray-600">
              {columns.map((c, i) => {
                const f = state.filters[c.key], sorted = state.sort?.key === c.key ? state.sort.dir : null
                return (
                  <th key={c.key} className={cn("sticky top-0 bg-gray-50 px-2 py-2.5 font-semibold align-bottom shadow-[inset_0_-1px_0_#e5e7eb]", i === 0 ? "left-0 z-20" : "z-10", open === c.key && "z-30", c.align === "right" || c.type === "number" ? "text-right" : "text-left", c.className)}>
                    {c.action ? c.label : (
                      <span className={cn("inline-flex flex-col gap-0.5", c.align === "right" || c.type === "number" ? "items-end" : "items-start")}>
                        <span>{c.label}</span>
                        <span className="inline-flex items-center gap-1">
                        <button type="button" aria-label={`Trier par ${c.label}`} title={c.hint ?? `Trier par ${c.label.toLowerCase()}`} className="inline-flex items-center gap-1 text-inherit hover:text-gray-900"
                          onClick={() => set({ sort: sorted === "asc" ? { key: c.key, dir: "desc" } : sorted === "desc" ? null : { key: c.key, dir: "asc" } })}>
                          {sorted === "asc" ? <ArrowUp className="w-3 h-3 text-blue-600" /> : sorted === "desc" ? <ArrowDown className="w-3 h-3 text-blue-600" /> : <ArrowUpDown className="w-3 h-3 opacity-40" />}
                        </button>
                        <button type="button" aria-label={`Filtrer ${c.label}`} title={`Filtrer ${c.label.toLowerCase()}`} onClick={() => setOpen(open === c.key ? null : c.key)}
                          className={cn("p-0.5 rounded hover:bg-gray-200", active(f) ? "text-blue-600 bg-blue-50" : "text-gray-400")}>
                          <Filter className="w-3 h-3" />
                        </button>
                        </span>
                      </span>
                    )}
                    {open === c.key && (
                      <>
                        <div className="fixed inset-0 z-20" onClick={() => setOpen(null)} />
                        <div className={cn("absolute z-30 top-full mt-1 w-60 p-3 bg-white border border-gray-200 rounded-lg shadow-lg text-left font-normal space-y-2", i > columns.length / 2 ? "right-0" : "left-0")}>
                          <FilterBody column={c} rows={rows} value={f ?? {}} onChange={v => setFilter(c.key, v)} />
                          <div className="flex justify-between pt-1">
                            <button type="button" className="text-xs text-gray-500 hover:text-gray-800" onClick={() => setFilter(c.key, {})}>Effacer</button>
                            <button type="button" className="text-xs font-medium text-blue-700" onClick={() => setOpen(null)}>Fermer</button>
                          </div>
                        </div>
                      </>
                    )}
                  </th>
                )
              })}
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {!shown.length && <tr><td colSpan={columns.length} className="px-4 py-12 text-center text-gray-400">{any ? "Aucune ligne ne correspond aux filtres" : empty}</td></tr>}
            {shown.map(r => {
              const id = rowKey(r)
              return (
                <Fragment key={id}>
                  <tr className={cn("group hover:bg-blue-50/30", expand && "cursor-pointer", rowClass?.(r))}
                    onClick={expand ? e => { if (!(e.target as HTMLElement).closest("a,button,input,select,label")) setExpanded(expanded === id ? null : id) } : undefined}>
                    {columns.map((c, i) => {
                      const v = c.value(r)
                      return <td key={c.key} className={cn("px-2 py-2.5", i === 0 && "sticky left-0 z-[5] bg-white group-hover:bg-blue-50 max-w-[45vw]", c.align === "right" || c.type === "number" ? "text-right tabular-nums" : "", c.className)}>
                        {c.render ? c.render(r) : v == null || v === "" ? <span className="text-gray-300">-</span> : c.type === "number" ? Number(v).toLocaleString("fr") : c.type === "date" ? dateFr(String(v)) : v}
                      </td>
                    })}
                  </tr>
                  {expand && expanded === id && <tr><td colSpan={columns.length} className="p-0 bg-gray-50/60">{expand(r)}</td></tr>}
                </Fragment>
              )
            })}
          </tbody>
          {totals.length > 0 && filtered.length > 0 && (
            <tfoot><tr className="border-t border-gray-200 bg-gray-50 text-xs font-semibold text-gray-700">
              {columns.map((c, i) => <td key={c.key} className={cn("px-2 py-2", c.align === "right" || c.type === "number" ? "text-right tabular-nums" : "")}>
                {c.total ? filtered.reduce((s, r) => s + Number(c.value(r) ?? 0), 0).toLocaleString("fr", { maximumFractionDigits: 2 }) : i === 0 ? (any ? "Total filtré" : "Total") : ""}
              </td>)}
            </tr></tfoot>
          )}
        </table>
      </div>
      {pages > 1 && (
        <div className="flex items-center justify-end gap-3 px-4 py-2.5 border-t border-gray-100 text-xs text-gray-600">
          <button type="button" disabled={page <= 1} onClick={() => set({ page: page - 1 })} className="px-2 py-1 rounded border border-gray-200 disabled:opacity-40">Précédent</button>
          <span>Page {page} / {pages}</span>
          <button type="button" disabled={page >= pages} onClick={() => set({ page: page + 1 })} className="px-2 py-1 rounded border border-gray-200 disabled:opacity-40">Suivant</button>
        </div>
      )}
    </div>
    </>
  )
}

export const dateFr = (s: string | null | undefined) => (s ? new Date(s.length === 10 ? `${s}T12:00:00Z` : s).toLocaleDateString("fr-FR", { timeZone: "Africa/Conakry" }) : "-")

function FilterBody<T>({ column, rows, value, onChange }: { column: Column<T>; rows: T[]; value: FilterValue; onChange: (v: FilterValue) => void }) {
  const cls = "w-full px-2 py-1.5 text-sm border border-gray-200 rounded"
  const values = useMemo(() => column.type === "list" ? [...new Set(rows.map(r => String(column.value(r) ?? "-")))].sort((a, b) => a.localeCompare(b, "fr")) : [], [column, rows])
  if (column.type === "list") return (
    <div className="max-h-56 overflow-y-auto space-y-1">
      {values.map(v => (
        <label key={v} className="flex items-center gap-2 text-sm text-gray-700">
          <input type="checkbox" checked={value.list?.includes(v) ?? false} onChange={e => onChange({ list: e.target.checked ? [...(value.list ?? []), v] : (value.list ?? []).filter(x => x !== v) })} />
          {v}
        </label>
      ))}
    </div>
  )
  if (column.type === "number" || column.type === "date") return (
    <div className="space-y-2">
      <label className="block text-xs text-gray-500">{column.type === "date" ? "Du" : "Au moins"}<input type={column.type} step="any" className={cls} value={value.min ?? ""} onChange={e => onChange({ ...value, min: e.target.value })} /></label>
      <label className="block text-xs text-gray-500">{column.type === "date" ? "Au" : "Au plus"}<input type={column.type} step="any" className={cls} value={value.max ?? ""} onChange={e => onChange({ ...value, max: e.target.value })} /></label>
    </div>
  )
  return <input autoFocus aria-label={`Filtre ${column.label}`} className={cls} placeholder="Contient…" value={value.text ?? ""} onChange={e => onChange({ text: e.target.value })} />
}
