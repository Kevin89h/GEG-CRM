"use client"

import { useMemo, useState, useSyncExternalStore } from "react"

const noop = () => () => {}
const pack = (v: unknown) => JSON.stringify(v instanceof Set ? { set: [...v] } : { v })
function unpack<T>(raw: string | null, initial: T): T {
  try { const j = raw ? JSON.parse(raw) : null; return !j ? initial : "set" in j ? new Set(j.set) as T : j.v as T } catch { return initial }
}

/**
 * useState kept for the browser tab: a list finds its search, filters, sort and page again when the user comes back to
 * it (CRM standard, GEG 30/12/2026). `key` is unique per list and field.
 */
export function useSticky<T>(key: string, initial: T): [T, (v: T | ((prev: T) => T)) => void] {
  const k = `liste:${key}`
  const raw = useSyncExternalStore(noop, () => sessionStorage.getItem(k), () => null)
  const [local, setLocal] = useState<{ v: T } | null>(null)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const kept = useMemo(() => unpack(raw, initial), [raw])
  const set = (v: T | ((prev: T) => T)) => {
    let prev = local ? local.v : kept
    try { prev = unpack(sessionStorage.getItem(k), prev) } catch { /* private browsing */ }
    const next = typeof v === "function" ? (v as (p: T) => T)(prev) : v
    try { sessionStorage.setItem(k, pack(next)) } catch { /* private browsing */ }
    setLocal({ v: next })
  }
  return [local ? local.v : kept, set]
}
