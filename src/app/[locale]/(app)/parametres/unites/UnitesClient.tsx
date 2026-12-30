"use client"

import { useState } from "react"
import Link from "next/link"
import { cn } from "@/lib/utils"
import { LISTS, type ListName } from "@/lib/catalog-refs"
import CategoriesList, { type CategoryRow } from "./CategoriesList"
import PackagingsList, { type PackagingRow } from "./PackagingsList"
import ValuesList, { type ValueRow } from "./ValuesList"
import { n } from "./shared"

type Tab = ListName | "categories" | "conditionnements"
const TABS: Tab[] = ["categories", "marque", "sae", "sae_trans", "iso_vg", "nlgi", "contenant", "contenance", "mesure", "conditionnements"]
const LABEL = (t: Tab) => (t === "categories" ? "Catégories et sous-catégories" : t === "conditionnements" ? "Conditionnements validés" : LISTS[t].label)

export default function UnitesClient({ locale, company, initialTab, toConfirm, missing, ...props }: {
  locale: string; company: string; initialTab: string; categories: CategoryRow[]; values: ValueRow[]; packagings: PackagingRow[]; toConfirm: number; missing: number
}) {
  const [tab, setTab] = useState<Tab>(TABS.find(t => t === initialTab) ?? "categories")
  const [categories, setCategories] = useState(props.categories), [values, setValues] = useState(props.values), [packagings, setPackagings] = useState(props.packagings)
  const open = (t: Tab) => { setTab(t); window.history.replaceState(null, "", `?liste=${t}`) }
  const total = (t: Tab) => (t === "categories" ? categories : t === "conditionnements" ? packagings : values.filter(v => v.list === t)).filter(x => x.is_active).length
  return (
    <div className="space-y-5">
      <p className="text-sm text-gray-600">{company}. Listes provisoires, à compléter et à valider par les équipes GEG. Seuls les Admins et Super admins les modifient. Rien n&apos;est supprimé : une valeur désactivée quitte les listes, les fiches qui l&apos;utilisent la gardent.</p>
      <div className="grid md:grid-cols-[230px_1fr] gap-4 items-start">
        <label className="md:hidden text-sm font-medium text-gray-700">Liste<select className="mt-1 w-full px-3 py-2 border border-gray-200 rounded-lg bg-white font-normal" value={tab} onChange={e => open(e.target.value as Tab)}>{TABS.map(t => <option key={t} value={t}>{LABEL(t)} ({total(t)})</option>)}</select></label>
        <nav aria-label="Listes du catalogue" className="hidden md:block bg-white rounded-xl border border-gray-200 p-2 text-sm">{TABS.map(t => (
          <button key={t} type="button" data-testid={`tab-${t}`} aria-current={t === tab ? "true" : undefined} onClick={() => open(t)} className={cn("w-full flex justify-between gap-2 px-3 py-2 rounded-lg text-left", t === tab ? "bg-blue-50 text-blue-700 font-medium" : "text-gray-700 hover:bg-gray-50")}>{LABEL(t)}<span className="text-gray-400 tabular-nums">{total(t)}</span></button>))}</nav>
        {tab === "categories" ? <CategoriesList rows={categories} onChange={setCategories} />
          : tab === "conditionnements" ? <PackagingsList rows={packagings} values={values} onChange={setPackagings} />
          : <ValuesList key={tab} list={tab} rows={values.filter(v => v.list === tab)} measures={values.filter(v => v.list === "mesure")} onChange={r => setValues(x => [...x.filter(v => v.list !== tab), ...r])} />}
      </div>
      {toConfirm + missing > 0 && <section className="rounded-xl border border-amber-200 bg-amber-50 px-5 py-4 text-sm text-amber-900" data-testid="to-confirm">
        <h2 className="font-semibold">Anciennes fiches à valider à la main</h2>
        <p>{n(toConfirm, "fiche")} avec une ancienne valeur à confirmer, {n(missing, "fiche")} sans conditionnement. Rien n&apos;est converti automatiquement. <Link className="text-blue-700 hover:underline" href={`/${locale}/stock/produits`}>Ouvrir le catalogue</Link> et filtrer la colonne « Contrôle du conditionnement ».</p>
      </section>}
    </div>
  )
}
