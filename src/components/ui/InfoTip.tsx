"use client"

import { useEffect, useRef, useState } from "react"
import { HelpCircle } from "lucide-react"

/** Secondary explanation behind a small « ? »: mouse, keyboard and finger. The bubble always stays inside the screen. */
export function InfoTip({ text }: { text: string }) {
  const ref = useRef<HTMLButtonElement>(null)
  const [at, setAt] = useState<{ top: number; left: number } | null>(null)
  const open = () => { const r = ref.current!.getBoundingClientRect(); setAt({ top: r.bottom + 6, left: Math.max(8, Math.min(r.left - 100, window.innerWidth - 248)) }) }
  const close = () => setAt(null)
  useEffect(() => {
    if (!at) return
    const outside = (e: Event) => { if (e.type !== "pointerdown" || !ref.current?.contains(e.target as Node)) close() }
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") close() }
    window.addEventListener("scroll", outside, true); window.addEventListener("pointerdown", outside); window.addEventListener("keydown", key)
    return () => { window.removeEventListener("scroll", outside, true); window.removeEventListener("pointerdown", outside); window.removeEventListener("keydown", key) }
  }, [at])
  return (
    <button ref={ref} type="button" aria-label={`Aide : ${text}`} onClick={open} onFocus={open} onBlur={close}
      onPointerEnter={e => { if (e.pointerType === "mouse") open() }} onPointerLeave={e => { if (e.pointerType === "mouse") close() }}
      className="inline-flex align-middle ml-1 p-0.5 -my-0.5 text-gray-400 hover:text-blue-700 rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500">
      <HelpCircle className="w-3.5 h-3.5" aria-hidden="true" />
      {at && <span role="tooltip" style={at} className="fixed z-50 w-60 px-3 py-2 text-xs font-normal normal-case tracking-normal text-left whitespace-normal text-white bg-gray-900 rounded-lg shadow-lg">{text}</span>}
    </button>
  )
}
