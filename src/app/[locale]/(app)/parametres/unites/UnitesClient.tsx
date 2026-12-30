"use client"

import { useState } from "react"
import Link from "next/link"
import { Button } from "@/components/ui/Button"
import { MEASURES, PACKAGING_KINDS, measuresOf, needsCapacity, packagingLabel, sortPackagings, type Packaging } from "@/lib/packaging"

export interface CategoryRow { id: string; name: string; is_active: boolean; products: number; merged: string[] }
type PackagingRow = Packaging & { products: number }
const input = "mt-1 px-3 py-2 text-sm border border-gray-200 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
const box = "bg-white rounded-xl border border-gray-200 px-5 py-4 text-sm"
const n = (x: number, one: string) => `${x.toLocaleString("fr")} ${one}${x > 1 ? "s" : ""}`

async function send(url: string, method: "POST" | "PATCH", body: unknown) {
  try {
    const res = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
    const json = await res.json().catch(() => ({}))
    return res.ok ? { ok: true as const, data: json } : { ok: false as const, error: (json.error as string) ?? "Rien n'a été enregistré" }
  } catch { return { ok: false as const, error: "Connexion impossible : rien n'a été enregistré" } }
}
function Message({ m }: { m: { ok: boolean; text: string } | null }) {
  return m && <p role={m.ok ? "status" : "alert"} className={`mt-3 rounded-lg px-3 py-2 ${m.ok ? "text-emerald-800 bg-emerald-50" : "text-red-700 bg-red-50"}`}>{m.text}</p>
}

export default function UnitesClient({ locale, company, categories, packagings, toConfirm, missing }: {
  locale: string; company: string; categories: CategoryRow[]; packagings: PackagingRow[]; toConfirm: number; missing: number
}) {
  return (
    <div className="space-y-5">
      <p className="text-sm text-gray-600">{company}. Réservé aux Admins et Super admins. Rien n&apos;est supprimé : une valeur désactivée quitte les listes, les fiches qui l&apos;utilisent la gardent.</p>
      <Categories initial={categories} />
      <Packagings initial={packagings} />
      {toConfirm + missing > 0 && <section className="rounded-xl border border-amber-200 bg-amber-50 px-5 py-4 text-sm text-amber-900" data-testid="to-confirm">
        <h2 className="font-semibold">Anciennes fiches à valider à la main</h2>
        <p>{n(toConfirm, "fiche")} avec une ancienne valeur à confirmer, {n(missing, "fiche")} sans conditionnement. Rien n&apos;est converti automatiquement. <Link className="text-blue-700 hover:underline" href={`/${locale}/stock/produits`}>Ouvrir le catalogue</Link> et filtrer la colonne « Contrôle du conditionnement ».</p>
      </section>}
    </div>
  )
}

function Categories({ initial }: { initial: CategoryRow[] }) {
  const [rows, setRows] = useState(initial)
  const [name, setName] = useState("")
  const [edit, setEdit] = useState<{ id: string; name: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [m, setM] = useState<{ ok: boolean; text: string } | null>(null)
  const sort = (l: CategoryRow[]) => [...l].sort((a, b) => a.name.localeCompare(b.name, "fr"))
  async function run(method: "POST" | "PATCH", body: Record<string, unknown>, done: (x: CategoryRow) => string) {
    setBusy(true); setM(null)
    const r = await send("/api/parametres/categories", method, body)
    setBusy(false)
    if (!r.ok) { setM({ ok: false, text: r.error }); return }
    setRows(l => sort(method === "POST" ? [...l, { ...r.data, products: 0, merged: [] }] : l.map(x => x.id === r.data.id ? { ...x, ...r.data } : x)))
    if (method === "POST") setName("")
    setEdit(null); setM({ ok: true, text: done(r.data) })
  }
  return (
    <section className={box} data-testid="categories">
      <h2 className="text-lg font-semibold text-gray-900">Catégories de produits</h2>
      <form className="flex flex-wrap items-end gap-2 mt-2" onSubmit={e => { e.preventDefault(); run("POST", { name }, x => `Catégorie « ${x.name} » ajoutée.`) }}>
        <label className="font-medium text-gray-700">Nouvelle catégorie<input className={`${input} block w-72 font-normal`} maxLength={60} value={name} onChange={e => setName(e.target.value)} /></label>
        <Button type="submit" disabled={busy || !name.trim()}>Ajouter</Button>
      </form>
      <Message m={m} />
      <ul className="mt-3 divide-y divide-gray-100">{rows.length === 0 && <li className="py-2 text-gray-500">Aucune catégorie</li>}{rows.map(c => (
        <li key={c.id} className="flex flex-wrap items-center gap-3 py-2">
          {edit?.id === c.id ? <form className="flex-1 flex gap-2" onSubmit={e => { e.preventDefault(); run("PATCH", { id: c.id, name: edit.name }, x => `Catégorie renommée « ${x.name} ».`) }}>
            <input autoFocus aria-label="Nom de la catégorie" className={`${input} !mt-0 flex-1`} maxLength={60} value={edit.name} onChange={e => setEdit({ id: c.id, name: e.target.value })} /><Button size="sm" type="submit" disabled={busy || !edit.name.trim()}>Enregistrer</Button><Button size="sm" type="button" variant="secondary" onClick={() => setEdit(null)}>Annuler</Button></form> : <>
            <span className={`flex-1 font-medium ${c.is_active ? "text-gray-900" : "text-gray-400"}`}>{c.name}{!c.is_active && " (désactivée)"}{c.merged.length > 0 && <span className="block text-xs font-normal text-gray-500">Regroupe l&apos;ancienne catégorie « {c.merged.join(" », « ")} »</span>}</span>
            <span className="text-gray-500 tabular-nums">{n(c.products, "produit")}</span>
            <button type="button" className="text-blue-700 hover:underline" disabled={busy} onClick={() => { setM(null); setEdit({ id: c.id, name: c.name }) }}>Renommer</button>
            <button type="button" className="text-blue-700 hover:underline w-20 text-left" disabled={busy} onClick={() => run("PATCH", { id: c.id, is_active: !c.is_active }, x => `Catégorie « ${x.name} » ${x.is_active ? "réactivée" : "désactivée"}.`)}>{c.is_active ? "Désactiver" : "Réactiver"}</button></>}
        </li>))}</ul>
    </section>
  )
}

function Packagings({ initial }: { initial: PackagingRow[] }) {
  const [rows, setRows] = useState(initial)
  const [kind, setKind] = useState(""), [capacity, setCapacity] = useState(""), [measure, setMeasure] = useState("")
  const [busy, setBusy] = useState(false)
  const [m, setM] = useState<{ ok: boolean; text: string } | null>(null)
  const label = packagingLabel(kind, capacity, measure)
  const choose = (k: string) => { setKind(k); setM(null); if (!needsCapacity(k)) setCapacity(""); if (k === "piece" || !(measuresOf(k) as readonly string[]).includes(measure)) setMeasure("") }
  async function add() {
    setBusy(true); setM(null)
    const r = await send("/api/units", "POST", { kind, capacity: needsCapacity(kind) ? capacity : null, measure: kind === "piece" ? "pcs" : measure })
    setBusy(false)
    if (!r.ok) { setM({ ok: false, text: r.error }); return }
    setRows(l => sortPackagings([...l, { ...r.data, products: 0 }])); setKind(""); setCapacity(""); setMeasure(""); setM({ ok: true, text: `Conditionnement « ${r.data.name} » ajouté.` })
  }
  async function toggle(p: PackagingRow) {
    setBusy(true); setM(null)
    const r = await send(`/api/units/${p.id}`, "PATCH", { is_active: !p.is_active })
    setBusy(false)
    if (!r.ok) { setM({ ok: false, text: r.error }); return }
    setRows(l => l.map(x => x.id === p.id ? { ...x, is_active: r.data.is_active } : x)); setM({ ok: true, text: `Conditionnement « ${p.name} » ${r.data.is_active ? "réactivé" : "désactivé"}.` })
  }
  return (
    <section className={box} data-testid="packagings">
      <h2 className="text-lg font-semibold text-gray-900">Conditionnements</h2>
      <form className="flex flex-wrap items-end gap-3 mt-2 font-medium text-gray-700" onSubmit={e => { e.preventDefault(); add() }}>
        <label>Type<select data-testid="pk-kind" className={`${input} block w-40 font-normal`} value={kind} onChange={e => choose(e.target.value)}><option value="">Choisir…</option>{PACKAGING_KINDS.map(k => <option key={k.value} value={k.value}>{k.label}</option>)}</select></label>
        {(!kind || needsCapacity(kind)) && <label>Contenance<input data-testid="pk-capacity" inputMode="decimal" className={`${input} block w-32 font-normal`} value={capacity} onChange={e => { setCapacity(e.target.value); setM(null) }} /></label>}
        {kind !== "piece" && <label>Unité de mesure<select data-testid="pk-measure" className={`${input} block w-32 font-normal`} value={measure} onChange={e => { setMeasure(e.target.value); setM(null) }}><option value="">Choisir…</option>{(kind ? measuresOf(kind) : MEASURES).map(u => <option key={u}>{u}</option>)}</select></label>}
        <p className="pb-2 font-normal text-gray-500">Libellé : <strong data-testid="pk-label" className="text-gray-900">{label ?? "à compléter"}</strong></p>
        <Button type="submit" disabled={busy || !label}>Ajouter</Button>
      </form>
      <Message m={m} />
      <ul className="mt-3 grid sm:grid-cols-2 gap-x-8">{rows.map(p => (
        <li key={p.id} className="flex items-center gap-3 py-2 border-b border-gray-100">
          <span className={`flex-1 font-medium ${p.is_active ? "text-gray-900" : "text-gray-400"}`}>{p.name}{!p.is_active && " (désactivé)"}</span><span className="text-gray-500 tabular-nums">{n(p.products, "produit")}</span>
          <button type="button" className="text-blue-700 hover:underline w-20 text-left" disabled={busy} onClick={() => toggle(p)}>{p.is_active ? "Désactiver" : "Réactiver"}</button>
        </li>))}</ul>
    </section>
  )
}
