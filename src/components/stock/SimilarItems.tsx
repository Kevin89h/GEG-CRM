"use client"

import { useState } from "react"
import { AlertTriangle, ChevronDown, ExternalLink } from "lucide-react"
import { cn } from "@/lib/utils"
import type { Similar } from "@/lib/similar-items"

/** Warning always visible; only the list folds. */
export default function SimilarItems({ items, locale, confirmed, onConfirm }: { items: Similar[]; locale: string; confirmed: boolean; onConfirm: (v: boolean) => void }) {
  const [open, setOpen] = useState(false)
  if (!items.length) return null
  const close = items.filter(s => s.active && !s.distinct).length
  return (
    <div data-testid="similar" className={cn("rounded-lg border px-3 py-2 font-normal", close ? "border-amber-300 bg-amber-50" : "border-gray-200 bg-gray-50")}>
      <button type="button" data-testid="similar-toggle" aria-expanded={open} className="w-full flex items-center gap-2 text-left" onClick={() => setOpen(o => !o)}>
        <AlertTriangle className={cn("w-4 h-4 flex-shrink-0", close ? "text-amber-600" : "text-gray-400")} />
        <span className="flex-1 font-semibold text-gray-800">{close ? `${close} article${close > 1 ? "s" : ""} similaire${close > 1 ? "s" : ""} déjà au catalogue` : `${items.length} article${items.length > 1 ? "s" : ""} proche${items.length > 1 ? "s" : ""}, mais distinct${items.length > 1 ? "s" : ""}`}</span>
        <span className="text-xs text-blue-700 whitespace-nowrap">{open ? "Masquer la liste" : "Voir la liste"}</span><ChevronDown className={cn("w-4 h-4 text-gray-500 transition", open && "rotate-180")} />
      </button>
      {open && <ul data-testid="similar-list" className="mt-2 space-y-1.5 max-h-52 overflow-y-auto">{items.map(s => (
        <li key={s.id} className="rounded-md border border-gray-200 bg-white px-3 py-2 text-xs flex items-start justify-between gap-3">
          <div className="min-w-0"><p className="text-sm font-medium text-gray-900">{s.name}{!s.active ? <span className="ml-2 text-xs text-gray-500">Désactivé</span> : s.distinct && <span className="ml-2 text-xs text-emerald-700">Article distinct</span>}</p>
            <p className="text-gray-600">{[s.code, s.brand, s.packaging ?? "Conditionnement non renseigné", s.category].filter(Boolean).join(" · ")}</p><p className="text-gray-500">{s.reasons.join(", ")}</p></div>
          <a href={`/${locale}/stock/produits/${s.id}`} target="_blank" rel="noopener noreferrer" className="flex-shrink-0 inline-flex items-center gap-1 text-blue-700 hover:underline">Voir la fiche <ExternalLink className="w-3 h-3" /></a>
        </li>))}</ul>}
      {close > 0 && <label className="mt-2 flex items-start gap-2 text-sm text-amber-900"><input type="checkbox" data-testid="similar-confirm" className="mt-0.5" checked={confirmed} onChange={e => onConfirm(e.target.checked)} /> J&apos;ai vérifié : aucun de ces articles n&apos;est celui que je crée</label>}
    </div>
  )
}
