"use client"

import { InfoTip } from "@/components/ui/InfoTip"
import { useState } from "react"
import { Button } from "@/components/ui/Button"
import type { CatalogValue } from "@/lib/catalog-refs"
import { packagingLabel, sortPackagings, type Packaging } from "@/lib/packaging"
import { Message, box, input, link, n, send, useOff, type Note } from "./shared"

export type PackagingRow = Packaging & { products: number }

/** Commercial packagings: container, number of units, capacity of one unit. Every choice comes from the lists; the label is automatic. */
export default function PackagingsList({ rows, values, onChange }: { rows: PackagingRow[]; values: CatalogValue[]; onChange: (rows: PackagingRow[]) => void }) {
  const on = (l: string) => values.filter(v => v.list === l && v.is_active)
  const kinds = on("contenant"), capacities = on("contenance"), measures = on("mesure")
  const [kind, setKind] = useState(""), [count, setCount] = useState("1"), [size, setSize] = useState("")
  const [busy, setBusy] = useState(false), [m, setM] = useState<Note>(null)
  const { shown, toggle: off } = useOff(rows)
  // « 1 L » is a capacity of the list, « pcs » counts units without capacity (box of 24 units), « vrac:L » is a measure alone
  const cap = capacities.find(c => c.name === size), body = { kind, unit_count: count, capacity: cap?.capacity ?? null, measure: cap?.measure ?? (size === "pcs" ? "pcs" : size.startsWith("vrac:") ? size.slice(5) : kind === "piece" ? "pcs" : null) }
  const label = packagingLabel({ kindName: kinds.find(k => k.cle === kind)?.name, kind, count, capacity: cap?.name ?? null, measure: body.measure })
  const plain = kind === "piece" || kind === "vrac"
  async function add() {
    setBusy(true); setM(null)
    const r = await send("/api/units", "POST", body)
    setBusy(false)
    if (!r.ok) { setM({ ok: false, text: r.error }); return }
    onChange(sortPackagings([...rows, { ...r.data, products: 0 }])); setKind(""); setCount("1"); setSize(""); setM({ ok: true, text: `Conditionnement « ${r.data.name} » ajouté.` })
  }
  async function toggle(p: PackagingRow) {
    setBusy(true); setM(null)
    const r = await send(`/api/units/${p.id}`, "PATCH", { is_active: !p.is_active })
    setBusy(false)
    if (!r.ok) { setM({ ok: false, text: r.error }); return }
    onChange(rows.map(x => (x.id === p.id ? { ...x, is_active: r.data.is_active } : x))); setM({ ok: true, text: `Conditionnement « ${p.name} » ${r.data.is_active ? "réactivé" : "désactivé"}.` })
  }
  return (
    <section className={box} data-testid="packagings">
      <h2 className="text-lg font-semibold text-gray-900">Conditionnements validés<InfoTip text="Seule liste proposée sur les fiches. Exemple, un carton de 12 bidons de 1 L : contenant Carton, 12 unités, 1 L. Aucune conversion entre conditionnements." /></h2>
      <form className="flex flex-wrap items-end gap-3 mt-2 font-medium text-gray-700" onSubmit={e => { e.preventDefault(); add() }}>
        <label>Contenant<select data-testid="pk-kind" className={`${input} block w-40`} value={kind} onChange={e => { setKind(e.target.value); setSize(""); setCount("1"); setM(null) }}><option value="">Choisir…</option>{kinds.map(k => <option key={k.id} value={k.cle}>{k.name}</option>)}</select></label>
        {!plain && <label>Nombre d&apos;unités<input data-testid="pk-count" type="number" min="1" step="1" className={`${input} block w-28`} value={count} onChange={e => { setCount(e.target.value); setM(null) }} /></label>}
        {kind !== "piece" && <label>{kind === "vrac" ? "Unité de mesure" : "Contenance de chaque unité"}<select data-testid="pk-size" className={`${input} block w-48`} value={size} onChange={e => { setSize(e.target.value); setM(null) }}><option value="">Choisir…</option>
          {kind === "vrac" ? measures.filter(x => x.family !== "pcs").map(x => <option key={x.id} value={`vrac:${x.name}`}>{x.name}</option>) : <>{capacities.map(c => <option key={c.id}>{c.name}</option>)}<option value="pcs">Sans contenance (pièces)</option></>}</select></label>}
        <p className="pb-2 font-normal text-gray-500">Libellé : <strong data-testid="pk-label" className="text-gray-900">{label ?? "à compléter"}</strong></p>
        <Button type="submit" disabled={busy || !label}>Ajouter</Button>
      </form>
      <p className="mt-1 text-xs text-gray-500">Une contenance absente s&apos;ajoute d&apos;abord dans la liste « Contenances ».</p>
      <Message m={m} />
      <ul className="mt-3 grid sm:grid-cols-2 gap-x-8">{shown.map(p => (
        <li key={p.id} className="flex items-center gap-3 py-2 border-b border-gray-100">
          <span className={`flex-1 font-medium ${p.is_active ? "text-gray-900" : "text-gray-400"}`}>{p.name}{!p.is_active && " (désactivé)"}</span><span className="text-gray-500 tabular-nums">{n(p.products, "produit")}</span>
          <button type="button" className={`${link} w-20 text-left`} disabled={busy} onClick={() => toggle(p)}>{p.is_active ? "Désactiver" : "Réactiver"}</button>
        </li>))}</ul>
      {off}
    </section>
  )
}
