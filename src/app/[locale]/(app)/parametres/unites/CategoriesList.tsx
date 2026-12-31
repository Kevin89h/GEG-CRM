"use client"

import { Fragment, useState } from "react"
import { Button } from "@/components/ui/Button"
import { GRADE, type Category, type GradeList } from "@/lib/catalog-refs"
import { TYPE_LABEL } from "@/lib/product-labels"
import { Message, box, input, link, n, send, useOff, type Note } from "./shared"

export type CategoryRow = Category & { products: number; merged: string[] }

/** Categories and sub-categories, with the rules the product form follows: article types, grade shown, mandatory choices. */
export default function CategoriesList({ rows, onChange }: { rows: CategoryRow[]; onChange: (rows: CategoryRow[]) => void }) {
  const [name, setName] = useState(""), [sub, setSub] = useState(""), [open, setOpen] = useState<string | null>(null)
  const [edit, setEdit] = useState<{ id: string; name: string } | null>(null)
  const [busy, setBusy] = useState(false), [m, setM] = useState<Note>(null)
  const byName = (a: CategoryRow, b: CategoryRow) => a.name.localeCompare(b.name, "fr")
  const { shown, toggle } = useOff(rows.filter(r => !r.parent_id || rows.some(p => p.id === r.parent_id)))
  const what = (c: Category) => (c.parent_id ? "Sous-catégorie" : "Catégorie")
  async function run(method: "POST" | "PATCH", body: Record<string, unknown>, done: (x: Category) => string) {
    setBusy(true); setM(null)
    const r = await send("/api/parametres/categories", method, body)
    setBusy(false)
    if (!r.ok) { setM({ ok: false, text: r.error }); return }
    onChange(method === "POST" ? [...rows, { ...r.data, products: 0, merged: [] }] : rows.map(x => (x.id === r.data.id ? { ...x, ...r.data } : x)))
    if (method === "POST") { setName(""); setSub("") }
    setEdit(null); setM({ ok: true, text: done(r.data) })
  }
  const saved = (x: Category) => `${what(x)} « ${x.name} » : réglage enregistré.`
  const grade = (c: CategoryRow, none: string) => (
    <label className="inline-flex items-center gap-2 text-gray-700">Grade<select aria-label={`Grade, ${c.name}`} className={`${input} !mt-0 !py-1`} disabled={busy} value={c.grade_list ?? ""} onChange={e => run("PATCH", { id: c.id, grade_list: e.target.value || null, grade_required: c.grade_required }, saved)}>
      <option value="">{none}</option>{(Object.keys(GRADE) as GradeList[]).map(g => <option key={g} value={g}>{GRADE[g].setting}</option>)}</select></label>)
  const required = (c: CategoryRow, k: "grade_required" | "grade_exempt" | "sub_required", text: string) => (
    <label className="inline-flex items-center gap-1.5 text-gray-700"><input type="checkbox" disabled={busy} checked={c[k]} onChange={e => run("PATCH", { id: c.id, [k]: e.target.checked }, saved)} /> {text}</label>)
  const line = (c: CategoryRow) => edit?.id === c.id
    ? <form className="flex-1 flex flex-wrap gap-2" onSubmit={e => { e.preventDefault(); run("PATCH", { id: c.id, name: edit.name }, x => `${what(x)} renommée « ${x.name} ».`) }}>
        <input autoFocus aria-label="Nom" className={`${input} !mt-0 flex-1 min-w-0`} maxLength={60} value={edit.name} onChange={e => setEdit({ id: c.id, name: e.target.value })} /><Button size="sm" type="submit" disabled={busy || !edit.name.trim()}>Enregistrer</Button><Button size="sm" type="button" variant="secondary" onClick={() => setEdit(null)}>Annuler</Button></form>
    : <><span className="text-gray-500 tabular-nums whitespace-nowrap">{n(c.products, "produit")}</span>
        <button type="button" className={link} disabled={busy} onClick={() => { setM(null); setEdit({ id: c.id, name: c.name }) }}>Renommer</button>
        <button type="button" className={`${link} w-20 text-left`} disabled={busy} onClick={() => run("PATCH", { id: c.id, is_active: !c.is_active }, x => `${what(x)} « ${x.name} » ${x.is_active ? "réactivée" : "désactivée"}.`)}>{c.is_active ? "Désactiver" : "Réactiver"}</button></>
  return (
    <section className={box} data-testid="categories">
      <h2 className="text-lg font-semibold text-gray-900">Catégories et sous-catégories</h2><p className="text-gray-500">Ouvrez une catégorie pour gérer ses sous-catégories et ce que demande le formulaire produit. Les types d&apos;article (Marchandise, Consommable, Service, Remise) sont fixes.</p>
      <form className="flex flex-wrap items-end gap-2 mt-2" onSubmit={e => { e.preventDefault(); run("POST", { name }, x => `Catégorie « ${x.name} » ajoutée.`) }}>
        <label className="font-medium text-gray-700">Nouvelle catégorie<input data-testid="cat-name" className={`${input} block w-72`} maxLength={60} value={name} onChange={e => setName(e.target.value)} /></label>
        <Button type="submit" disabled={busy || !name.trim()}>Ajouter</Button>
      </form>
      <Message m={m} />
      <ul className="mt-3 divide-y divide-gray-100">{shown.filter(c => !c.parent_id).sort(byName).map(c => { const subs = shown.filter(x => x.parent_id === c.id).sort(byName), on = open === c.id; return (
        <Fragment key={c.id}><li className="py-2" data-testid={`cat-${c.name}`}>
          <div className="flex flex-wrap items-center gap-3">
            {edit?.id !== c.id && <button type="button" aria-expanded={on} className="flex-1 min-w-[180px] text-left group" onClick={() => { setOpen(on ? null : c.id); setSub("") }}>
              <span className={`font-medium group-hover:underline ${c.is_active ? "text-gray-900" : "text-gray-400"}`}>{c.name}{!c.is_active && " (désactivée)"}</span>
              <span className="block text-xs text-gray-500">{[n(subs.length, "sous-catégorie"), (c.product_types ?? []).map(t => TYPE_LABEL[t]).join(", "), c.grade_list && GRADE[c.grade_list].setting].filter(Boolean).join(" · ")}{c.merged.length > 0 && <> · regroupe l&apos;ancienne « {c.merged.join(" », « ")} »</>}</span></button>}
            {line(c)}
          </div>
          {on && <div className="mt-3 rounded-lg bg-gray-50 px-4 py-3 space-y-3">
            <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
              <span className="text-gray-700">Types d&apos;article :</span>{Object.entries(TYPE_LABEL).map(([k, v]) => { const t = c.product_types ?? []; return <label key={k} className="inline-flex items-center gap-1.5"><input type="checkbox" disabled={busy} checked={t.includes(k)} onChange={e => run("PATCH", { id: c.id, product_types: e.target.checked ? [...t, k] : t.filter(x => x !== k) }, saved)} /> {v}</label> })}
              {grade(c, "Aucun")}{c.grade_list && required(c, "grade_required", "Grade obligatoire")}{c.grade_required && required(c, "grade_exempt", "« Non applicable » permis")}{required(c, "sub_required", "Sous-catégorie obligatoire")}
            </div>
            <ul className="divide-y divide-gray-200">{subs.map(s => (
              <li key={s.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">{edit?.id !== s.id && <><span className={`w-full font-medium ${s.is_active ? "text-gray-800" : "text-gray-400"}`}>{s.name}{!s.is_active && " (désactivée)"}</span>{grade(s, "Comme la catégorie")}{s.grade_list && required(s, "grade_required", "Obligatoire")}{s.grade_required && required(s, "grade_exempt", "« Non applicable » permis")}</>}{line(s)}</li>))}</ul>
            <form className="flex flex-wrap items-end gap-2" onSubmit={e => { e.preventDefault(); run("POST", { name: sub, parent_id: c.id }, x => `Sous-catégorie « ${x.name} » ajoutée dans « ${c.name} ».`) }}>
              <label className="font-medium text-gray-700">Nouvelle sous-catégorie<input data-testid="sub-name" className={`${input} block w-64`} maxLength={60} value={sub} onChange={e => setSub(e.target.value)} /></label><Button size="sm" type="submit" disabled={busy || !sub.trim()}>Ajouter</Button></form>
          </div>}
        </li></Fragment>) })}</ul>
      {toggle}
    </section>
  )
}
