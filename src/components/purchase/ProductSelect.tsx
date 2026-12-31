"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import { createPortal } from "react-dom"
import { Search } from "lucide-react"

export interface PickProduct { id: string; name: string; code: string | null; reference: string | null; brand: string | null; packaging: string | null; /** not followed in stock */ service?: boolean; type?: string | null }
const norm = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
export const productText = (p: PickProduct) => [p.code, p.name].filter(Boolean).join(" - ")

/** Product search by code, name, brand, commercial reference and packaging. */
export function ProductSelect({ products, value, onPick, label }: { products: PickProduct[]; value: string | null; onPick: (p: PickProduct) => void; label: string }) {
  const [text, setText] = useState<string | null>(null)
  const [pos, setPos] = useState<{ top: number; left: number; width: number } | null>(null)
  const ref = useRef<HTMLInputElement>(null)
  const current = products.find(p => p.id === value)
  const found = useMemo(() => {
    const words = norm(text ?? "").split(/\s+/).filter(Boolean)
    return products.filter(p => { const h = norm([p.code, p.name, p.brand, p.reference, p.packaging, (p.packaging ?? "").replace(" ", "")].filter(Boolean).join(" ")); return words.every(w => h.includes(w)) })
  }, [products, text])
  useEffect(() => {
    if (text === null) return
    const place = () => { const r = ref.current?.getBoundingClientRect(); if (r) { const width = Math.min(Math.max(r.width, 380), innerWidth - 16); setPos({ top: r.bottom + 4, left: Math.max(8, Math.min(r.left, innerWidth - width - 8)), width }) } }
    place()
    window.addEventListener("scroll", place, true); window.addEventListener("resize", place)
    return () => { window.removeEventListener("scroll", place, true); window.removeEventListener("resize", place) }
  }, [text])
  return (
    <div className="relative">
      <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-gray-400" />
      <input ref={ref} aria-label={label} placeholder="Code, nom, marque ou conditionnement…" value={text ?? (current ? productText(current) : "")}
        title={current ? productText(current) : undefined}
        onFocus={() => setText("")} onChange={e => setText(e.target.value)} onBlur={() => setTimeout(() => setText(null), 150)}
        onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); if (text && found[0]) { onPick(found[0]); ref.current?.blur() } } if (e.key === "Escape") ref.current?.blur() }}
        className="w-full pl-8 pr-2 py-2 text-sm border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500" />
      {text !== null && pos && createPortal(
        <ul style={{ position: "fixed", ...pos }} className="z-[60] max-h-72 overflow-y-auto bg-white border border-gray-200 rounded-lg shadow-lg py-1 text-sm">
          {!found.length && <li className="px-3 py-2 text-gray-400">Aucun produit : vérifiez le catalogue avant de créer une fiche</li>}
          {found.slice(0, 50).map(p => (
            <li key={p.id} onMouseDown={e => { e.preventDefault(); onPick(p); setText(null); ref.current?.blur() }} className="px-3 py-1.5 cursor-pointer hover:bg-blue-50">
              <span className="font-mono text-xs text-blue-700 mr-2">{p.code ?? "-"}</span>{p.name}
              <span className="ml-2 text-xs text-gray-400">{[p.brand, p.packaging].filter(Boolean).join(" · ")}</span>
            </li>
          ))}
          {found.length > 50 && <li className="px-3 py-2 text-xs text-gray-500">{found.length - 50} autres produits : précisez la recherche</li>}
        </ul>, document.body)}
    </div>
  )
}
