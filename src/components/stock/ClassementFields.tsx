"use client"

import { GRADE, classer, gradeRule, mainCategories, subCategories, type CatalogLists, type Classement } from "@/lib/catalog-refs"
import { TYPE_LABEL } from "@/lib/product-labels"

const NA = "non-applicable"

/** Type, category, sub-category and grade: the same four controlled lists on the creation form and on the sheet. */
export default function ClassementFields({ lists, value, onChange, className, labelClass = "", keep = [] }: {
  lists: CatalogLists | null; value: Classement; onChange: (c: Classement) => void; className: string; labelClass?: string
  /** Values already on the sheet, shown even when they left the lists */
  keep?: ({ id: string; name: string } | null)[]
}) {
  const all = lists?.categories ?? [], subs = subCategories(all, value.category_id), rule = gradeRule(all, value.category_id, value.subcategory_id)
  const set = (c: Partial<Classement>) => onChange(classer(all, value, c))
  const cat = all.find(c => c.id === value.category_id), grades = rule ? lists!.grades[rule.list].map(g => GRADE[rule.list].prefix + g) : []
  const cats = mainCategories(all, value.product_type), older = (id: string, l: { id: string }[]) => { const k = id && !l.some(c => c.id === id) && keep.find(x => x?.id === id); return k ? <option value={k.id}>{k.name} (valeur actuelle)</option> : null }
  const hint = (t: string) => <span className="block text-xs font-normal text-gray-500 mt-1">{t}</span>
  return <>
    <label className={labelClass}>Type d&apos;article *<select className={className} data-testid="new-type" value={value.product_type} onChange={e => set({ product_type: e.target.value })}>{Object.entries(TYPE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>{hint(["service", "discount"].includes(value.product_type) ? "Sans stock" : "Suivi en stock")}</label>
    <label className={labelClass}>Catégorie *<select className={className} data-testid="new-category" value={value.category_id} onChange={e => set({ category_id: e.target.value })}><option value="">{lists ? "Choisir…" : "Chargement…"}</option>{older(value.category_id, cats)}{cats.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
    {(subs.length > 0 || value.subcategory_id) && <label className={labelClass}>Sous-catégorie{cat?.sub_required ? " *" : ""}<select className={className} data-testid="new-subcategory" value={value.subcategory_id} onChange={e => set({ subcategory_id: e.target.value })}><option value="">{cat?.sub_required ? "Choisir…" : "Non précisée"}</option>{older(value.subcategory_id, subs)}{subs.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>}
    {rule && <label className={labelClass}>{GRADE[rule.list].label}{rule.required ? " *" : ""}<select className={className} data-testid="new-grade" value={value.grade_na ? NA : value.grade} onChange={e => set(e.target.value === NA ? { grade: "", grade_na: true } : { grade: e.target.value, grade_na: false })}><option value="">{rule.required ? "Choisir…" : "Non renseigné"}</option>{value.grade && !grades.includes(value.grade) && <option value={value.grade}>{value.grade} (désactivé)</option>}{grades.map(g => <option key={g}>{g}</option>)}{(rule.exempt || value.grade_na) && <option value={NA}>Non applicable à ce produit</option>}</select>{rule.exempt && hint("« Non applicable » seulement si le produit n'a pas de grade")}</label>}
  </>
}
