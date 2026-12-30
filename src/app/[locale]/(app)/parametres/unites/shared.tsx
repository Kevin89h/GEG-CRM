"use client"

import { useState } from "react"

export const input = "mt-1 px-3 py-2 text-sm font-normal border border-gray-200 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
export const box = "bg-white rounded-xl border border-gray-200 px-5 py-4 text-sm"
export const link = "text-blue-700 hover:underline disabled:opacity-50"
export const n = (x: number, one: string) => `${x.toLocaleString("fr")} ${one}${x > 1 ? "s" : ""}`
export type Note = { ok: boolean; text: string } | null

export async function send(url: string, method: "POST" | "PATCH", body: unknown) {
  try {
    const res = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
    const json = await res.json().catch(() => ({}))
    return res.ok ? { ok: true as const, data: json } : { ok: false as const, error: (json.error as string) ?? "Rien n'a été enregistré" }
  } catch { return { ok: false as const, error: "Connexion impossible : rien n'a été enregistré" } }
}
export function Message({ m }: { m: Note }) {
  return m && <p role={m.ok ? "status" : "alert"} className={`mt-3 rounded-lg px-3 py-2 ${m.ok ? "text-emerald-800 bg-emerald-50" : "text-red-700 bg-red-50"}`}>{m.text}</p>
}
/** Disabled values stay visible on request only: the list in use is read first */
export function useOff<T extends { is_active: boolean }>(rows: T[]) {
  const [off, setOff] = useState(false), hidden = rows.filter(r => !r.is_active).length
  return { shown: off ? rows : rows.filter(r => r.is_active), toggle: hidden > 0 && <button type="button" className={`${link} mt-3`} aria-pressed={off} onClick={() => setOff(!off)}>{off ? "Masquer les valeurs désactivées" : `Afficher les valeurs désactivées (${hidden})`}</button> }
}
