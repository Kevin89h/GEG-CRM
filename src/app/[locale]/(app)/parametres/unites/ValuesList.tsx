"use client"

import { InfoTip } from "@/components/ui/InfoTip"
import { useState } from "react"
import { Button } from "@/components/ui/Button"
import { LISTS, sortValues, type CatalogValue, type ListName } from "@/lib/catalog-refs"
import { Message, box, input, link, n, send, useOff, type Note } from "./shared"

export type ValueRow = CatalogValue & { used: number }
const FAMILY = [["volume", "Volume", "mL"], ["poids", "Poids", "g"]] as const
const norm = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()

/** One simple list: add, disable, put back. Only the spelling of a brand can be corrected. */
export default function ValuesList({ list, rows: all, measures, onChange }: { list: ListName; rows: ValueRow[]; measures: CatalogValue[]; onChange: (rows: ValueRow[]) => void }) {
  const def = LISTS[list]
  const [name, setName] = useState(""), [capacity, setCapacity] = useState(""), [measure, setMeasure] = useState(""), [family, setFamily] = useState(""), [factor, setFactor] = useState(""), [label, setLabel] = useState("")
  const [edit, setEdit] = useState<{ id: string; name: string } | null>(null)
  const [search, setSearch] = useState(""), [busy, setBusy] = useState(false), [m, setM] = useState<Note>(null)
  const { shown, toggle } = useOff(all), rows = shown.filter(r => norm(r.name).includes(norm(search)))
  const full = (v: CatalogValue) => (list === "mesure" ? (v.family === "pcs" ? v.label ?? v.name : `${v.name}${v.label && v.label !== v.name ? ` (${v.label})` : ""}`) : `${def.prefix ?? ""}${v.name}`)
  async function run(method: "POST" | "PATCH", body: Record<string, unknown>, done: (v: CatalogValue) => string) {
    setBusy(true); setM(null)
    const r = await send("/api/parametres/listes", method, body)
    setBusy(false)
    if (!r.ok) { setM({ ok: false, text: r.error }); return }
    onChange(sortValues(method === "POST" ? [...all, { ...r.data, used: 0 }] : all.map(x => (x.id === r.data.id ? { ...x, ...r.data } : x))))
    if (method === "POST") { setName(""); setCapacity(""); setFactor(""); setLabel("") }
    setEdit(null); setM({ ok: true, text: done(r.data) })
  }
  const ready = list === "contenance" ? capacity.trim() && measure : list === "mesure" ? name.trim() && family && factor.trim() : name.trim()
  return (
    <section className={box} data-testid={`list-${list}`}>
      <h2 className="text-lg font-semibold text-gray-900">{def.label}{def.hint && <InfoTip text={def.hint} />}</h2>
      <form className="flex flex-wrap items-end gap-3 mt-2 font-medium text-gray-700" onSubmit={e => { e.preventDefault(); run("POST", { list, name, capacity, measure, family, factor, label }, v => `« ${full(v)} » ajouté à la liste.`) }}>
        {list === "contenance" ? <>
          <label>Contenance<input data-testid="v-capacity" inputMode="decimal" className={`${input} block w-32`} value={capacity} onChange={e => setCapacity(e.target.value)} /></label>
          <label>Unité<select data-testid="v-measure" className={`${input} block w-28`} value={measure} onChange={e => setMeasure(e.target.value)}><option value="">Choisir…</option>{measures.filter(x => x.is_active && x.family !== "pcs").map(x => <option key={x.id}>{x.name}</option>)}</select></label>
        </> : <label>{list === "mesure" ? "Abréviation" : def.one}<input data-testid="v-name" maxLength={40} placeholder={def.example} className={`${input} block ${list === "mesure" ? "w-28" : "w-64"}`} value={name} onChange={e => setName(e.target.value)} /></label>}
        {list === "mesure" && <>
          <label>Nom complet<input className={`${input} block w-40`} maxLength={30} value={label} onChange={e => setLabel(e.target.value)} /></label>
          <label>Mesure<select data-testid="v-family" className={`${input} block w-32`} value={family} onChange={e => setFamily(e.target.value)}><option value="">Choisir…</option>{FAMILY.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
          <label>Valeur en {FAMILY.find(x => x[0] === family)?.[2] ?? "mL ou g"}<input data-testid="v-factor" inputMode="decimal" className={`${input} block w-32`} value={factor} onChange={e => setFactor(e.target.value)} /></label>
        </>}
        <Button type="submit" disabled={busy || !ready}>Ajouter</Button>
      </form>
      <Message m={m} />
      {all.length > 12 && <input type="search" aria-label={`Rechercher, ${def.label}`} placeholder="Rechercher…" className={`${input} !mt-3 block w-64`} value={search} onChange={e => setSearch(e.target.value)} />}
      <ul className="mt-3 grid sm:grid-cols-2 gap-x-8">{rows.length === 0 && <li className="py-2 text-gray-500">Aucune valeur</li>}{rows.map(v => (
        <li key={v.id} className="flex items-center gap-3 py-2 border-b border-gray-100">
          {edit?.id === v.id ? <form className="flex-1 flex gap-2" onSubmit={e => { e.preventDefault(); run("PATCH", { id: v.id, name: edit.name }, x => `Marque enregistrée « ${x.name} »${v.used ? `, corrigée sur ${n(v.used, "fiche")}` : ""}.`) }}>
            <input autoFocus aria-label="Nom de la marque" className={`${input} !mt-0 flex-1 min-w-0`} maxLength={40} value={edit.name} onChange={e => setEdit({ id: v.id, name: e.target.value })} /><Button size="sm" type="submit" disabled={busy || !edit.name.trim()}>Enregistrer</Button><Button size="sm" type="button" variant="secondary" onClick={() => setEdit(null)}>Annuler</Button></form> : <>
            <span className={`flex-1 font-medium ${v.is_active ? "text-gray-900" : "text-gray-400"}`}>{full(v)}{!v.is_active && " (désactivé)"}</span>
            {def.used && <span className="text-gray-500 tabular-nums whitespace-nowrap">{n(v.used, def.used)}</span>}
            {list === "marque" && <button type="button" className={link} disabled={busy} title={v.used ? `Corrige aussi ${n(v.used, "fiche")}` : undefined} onClick={() => { setM(null); setEdit({ id: v.id, name: v.name }) }}>Corriger</button>}
            <button type="button" className={`${link} w-20 text-left`} disabled={busy} onClick={() => run("PATCH", { id: v.id, is_active: !v.is_active }, x => `« ${full(x)} » ${x.is_active ? "réactivé" : "désactivé"}.`)}>{v.is_active ? "Désactiver" : "Réactiver"}</button></>}
        </li>))}</ul>
      {toggle}
    </section>
  )
}
