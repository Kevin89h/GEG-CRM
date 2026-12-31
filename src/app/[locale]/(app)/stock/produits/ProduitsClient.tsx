"use client"

import { useMemo, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { Link2, Merge, Plus } from "lucide-react"
import { Button } from "@/components/ui/Button"
import { Modal } from "@/components/ui/Modal"
import { DataTable, type Column } from "@/components/ui/DataTable"
import { StockTitle } from "@/components/stock/StockNav"
import { usePerms } from "@/components/PermissionsProvider"
import { formatCurrency } from "@/lib/utils"
import { PACKAGING_STATE, TYPE_LABEL, isGoods, type PackagingState } from "@/lib/product-labels"
import ProductForm from "@/components/stock/ProductForm"

export interface CatalogueRow {
  id: string; code: string | null; reference: string | null; name: string; brand: string | null; packaging: string | null; toValidate: boolean; toComplete: boolean; state: PackagingState; type: string
  category: string | null; subcategory: string | null; grade: string | null; merged: string | null; former: string | null; unit: string | null; active: boolean; sell: number | null; sellCurrency: string
  /** "produits.prix_achat" only */
  last?: number | null; lastCurrency?: string | null; lastOrder?: string | null
  /** "stock.valeur" only */
  cump?: number | null
}
export default function ProduitsClient({ rows, locale, company, currency, seeBuy, seeValue, merges, openNew }: {
  rows: CatalogueRow[]; locale: string; company: string; currency: string; seeBuy: boolean; seeValue: boolean; merges: number; openNew: boolean
}) {
  const router = useRouter()
  const { can } = usePerms()
  const canCreate = can("produits.gerer")   // display only: checked again by the API
  const [open, setOpen] = useState(openNew)
  const [onlyIncomplete, setOnlyIncomplete] = useState(false)
  const incomplete = rows.filter(r => r.toComplete).length
  const toCheck = rows.filter(r => r.active && (r.state === "a_confirmer" || r.state === "absent")).length

  const columns = useMemo<Column<CatalogueRow>[]>(() => {
    const href = (r: CatalogueRow) => `/${locale}/stock/produits/${r.id}`
    const missing = <span className="text-gray-400">Non renseigné</span>
    return [
      { key: "code", label: "Code", value: r => r.code, render: r => <Link className="font-medium text-blue-700 hover:underline whitespace-nowrap" href={href(r)}>{r.code ?? "Sans code"}</Link> },
      { key: "name", label: "Produit", className: "min-w-[170px]", value: r => r.name, render: r => <Link className="hover:text-blue-700 hover:underline" href={href(r)}>{r.name}{r.toValidate && <span className="block text-xs text-amber-700">Conditionnement à valider par un Manager</span>}{r.toComplete && <span className="block text-xs text-orange-700">Fiche à compléter</span>}{r.merged && <span className="block text-xs text-gray-500">Fusionnée dans {r.merged}</span>}{r.former && <span className="block text-xs text-gray-500">Regroupe {r.former}</span>}</Link> },
      { key: "brand", label: "Marque", type: "list", value: r => r.brand },
      { key: "category", label: "Catégorie", type: "list", value: r => r.category, render: r => r.category ? <span>{r.category}{r.subcategory && <span className="block text-xs text-gray-500">{r.subcategory}</span>}</span> : <span className="text-gray-300">-</span> },
      { key: "subcategory", label: "Sous-catégorie", type: "list", secondary: true, value: r => r.subcategory },
      { key: "grade", label: "Grade", type: "list", value: r => r.grade, render: r => r.grade ? <span className="whitespace-nowrap">{r.grade}</span> : <span className="text-gray-300">-</span> },
      { key: "packaging", label: "Conditionnement", type: "list", value: r => r.packaging, render: r => <span>{r.packaging ?? (isGoods(r.type) ? missing : <span className="text-gray-300">-</span>)}{r.state === "a_confirmer" && <span className="block text-xs text-amber-700">À confirmer</span>}</span> },
      ...(seeBuy ? [{ key: "last", label: "Dernier achat", type: "number" as const, hint: "Dernier prix d'achat : prix unitaire de la dernière commande fournisseur validée, hors frais annexes", value: (r: CatalogueRow) => r.last,
        render: (r: CatalogueRow) => r.last == null ? <span className="text-gray-300">-</span> : <span className="whitespace-nowrap" title={r.lastOrder ?? undefined}>{formatCurrency(r.last, r.lastCurrency ?? currency)}</span> }] : []),
      ...(seeValue ? [{ key: "cump", label: "CUMP", type: "number" as const, hint: "Coût moyen pondéré du stock de la société, frais annexes compris", value: (r: CatalogueRow) => r.cump == null ? null : Math.round(r.cump),
        render: (r: CatalogueRow) => r.cump == null ? <span className="text-gray-300">-</span> : <span className="whitespace-nowrap">{formatCurrency(r.cump, currency)}</span> }] : []),
      { key: "sell", label: "Prix de vente", type: "number", hint: "Prix de vente indicatif, proposé sur la fiche. Le prix réel est celui du devis ou de la facture.", value: r => r.sell, render: r => r.sell == null ? <span className="text-gray-300">-</span> : <span className="whitespace-nowrap">{formatCurrency(r.sell, r.sellCurrency)}</span> },
      { key: "status", label: "Fiche", type: "list", hint: "Une fiche à compléter reste utilisable dans les devis et factures.", value: r => r.merged ? "Fusionnée" : `${r.active ? "Active" : "Inactive"}${r.toComplete ? ", à compléter" : ""}` },
      { key: "state", label: "Contrôle du conditionnement", type: "list", secondary: true, hint: "Les anciennes fiches gardent leur valeur d'origine jusqu'à ce qu'une personne choisisse le bon conditionnement. Aucune quantité n'est convertie.", value: r => PACKAGING_STATE[r.state],
        render: r => r.state === "ok" ? <span className="text-gray-500">Validé</span> : r.state === "sans" ? <span className="text-gray-300">-</span> : <Link className="text-amber-700 hover:underline whitespace-nowrap" href={href(r)}>{PACKAGING_STATE[r.state]}{r.unit && r.unit !== r.packaging && <span className="block text-xs">ancienne unité : {r.unit}</span>}</Link> },
      { key: "type", label: "Type", type: "list", secondary: true, value: r => TYPE_LABEL[r.type] ?? r.type },
      { key: "reference", label: "Réf. commerciale", secondary: true, value: r => r.reference },
      { key: "former", label: "Anciens codes", secondary: true, hint: "Codes des fiches en double fusionnées dans celle-ci", value: r => r.former },
    ]
  }, [locale, currency, seeBuy, seeValue])

  return (
    <div className="space-y-4">
      <StockTitle title="Catalogue produits" subtitle={`${company} · ${rows.length.toLocaleString("fr")} fiches${toCheck ? ` · ${toCheck.toLocaleString("fr")} conditionnement${toCheck > 1 ? "s" : ""} à valider` : ""}`}>
        <Link href={`/${locale}/stock/produits/rattachements`} title="Relier les anciennes lignes libres des devis et factures aux fiches du catalogue" className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg border border-gray-200 bg-white text-gray-700 hover:bg-gray-50"><Link2 className="w-4 h-4" /> Lignes historiques à rattacher</Link>
        {can("catalogue.fusion") && <Link href={`/${locale}/stock/produits/fusion`} title="Réunir deux fiches du même produit, sans perdre leur historique" className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg border border-gray-200 bg-white text-gray-700 hover:bg-gray-50"><Merge className="w-4 h-4" /> Fusionner des doublons{merges > 0 && ` (${merges} à valider)`}</Link>}
        {incomplete > 0 && <Button variant="secondary" aria-pressed={onlyIncomplete} onClick={() => setOnlyIncomplete(v => !v)}>{onlyIncomplete ? "Toutes les fiches" : `À compléter (${incomplete})`}</Button>}
        {canCreate && <Button onClick={() => setOpen(true)}><Plus className="w-4 h-4" /> Nouveau produit</Button>}
      </StockTitle>
      <DataTable name="catalogue-produits" rows={onlyIncomplete ? rows.filter(r => r.toComplete) : rows} rowKey={r => r.id} columns={columns} initialSort={{ key: "code", dir: "desc" }} searchPlaceholder="Code, produit, marque, conditionnement…" empty="Aucune fiche" rowClass={r => r.active ? "" : "text-gray-400"} />

      <Modal open={open && canCreate} onClose={() => setOpen(false)} title="Nouveau produit" className="max-w-2xl">
        <ProductForm locale={locale} currency={currency} onCreated={p => router.push(`/${locale}/stock/produits/${p.id}`)} onCancel={() => setOpen(false)} />
      </Modal>
    </div>
  )
}
