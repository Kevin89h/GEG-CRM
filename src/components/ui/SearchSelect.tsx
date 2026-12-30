"use client"

import { useId, useMemo, useRef, useState } from "react"
import { ChevronDown, X } from "lucide-react"

const norm = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "")

/** A list with a search box: only a value of the list can be kept, a free text is never recorded. */
export function SearchSelect({ value, options, onChange, placeholder = "Rechercher…", empty, className, testId, label }: {
  value: string; options: string[]; onChange: (v: string) => void; placeholder?: string; empty: string; className: string; testId?: string; label: string
}) {
  const listId = useId()
  const [text, setText] = useState<string | null>(null), [at, setAt] = useState(0)
  const ref = useRef<HTMLInputElement>(null)
  const found = useMemo(() => { const t = norm(text ?? ""); return options.filter(o => norm(o).includes(t)) }, [options, text])
  const pick = (v: string) => { onChange(v); setText(null); ref.current?.blur() }
  return (
    <span className="relative block">
      <input ref={ref} role="combobox" aria-controls={listId} aria-label={label} aria-expanded={text !== null} aria-autocomplete="list" autoComplete="off" data-testid={testId} className={`${className} pr-14`} placeholder={placeholder} value={text ?? value}
        onFocus={() => { setText(""); setAt(0) }} onChange={e => { setText(e.target.value); setAt(0) }}
        onBlur={() => { const same = text && options.find(o => norm(o) === norm(text)); if (same) onChange(same); setText(null) }}
        onKeyDown={e => {
          if (e.key === "ArrowDown") { e.preventDefault(); setAt(i => Math.min(i + 1, found.length - 1)) }
          if (e.key === "ArrowUp") { e.preventDefault(); setAt(i => Math.max(i - 1, 0)) }
          if (e.key === "Enter") { e.preventDefault(); if (found[at]) pick(found[at]) }
          if (e.key === "Escape") { e.stopPropagation(); ref.current?.blur() }
        }} />
      {value && text === null && <button type="button" aria-label={`Effacer, ${label}`} className="absolute right-8 top-1/2 -translate-y-1/2 mt-0.5 text-gray-400 hover:text-gray-700" onClick={() => onChange("")}><X className="w-4 h-4" /></button>}
      <ChevronDown className="absolute right-2.5 top-1/2 -translate-y-1/2 mt-0.5 w-4 h-4 text-gray-400 pointer-events-none" />
      {text !== null && <ul id={listId} role="listbox" aria-label={label} className="absolute z-50 left-0 right-0 mt-1 max-h-56 overflow-y-auto bg-white border border-gray-200 rounded-lg shadow-lg py-1 text-sm font-normal text-gray-800">
        {!found.length && <li className="px-3 py-2 text-gray-500">{empty}</li>}
        {found.map((o, i) => <li key={o} role="option" aria-selected={i === at} className={`px-3 py-1.5 cursor-pointer hover:bg-blue-50 ${i === at ? "bg-blue-50" : ""}`} onMouseDown={e => { e.preventDefault(); pick(o) }}>{o}</li>)}
      </ul>}
    </span>
  )
}
