"use client"

import { useState } from "react"
import Link from "next/link"
import { usePathname } from "next/navigation"
import { ArrowLeftRight, ChevronDown, ClipboardList, PackagePlus, Plus, SlidersHorizontal, Trash2, Truck, Undo2, Wrench } from "lucide-react"
import { usePerms } from "@/components/PermissionsProvider"
import { cn } from "@/lib/utils"

/** Stock sections, and one menu for every operation the user is allowed to start. */
export default function StockNav({ locale }: { locale: string }) {
  const { can } = usePerms()
  const path = usePathname().replace(`/${locale}/`, "")
  const [open, setOpen] = useState(false)
  const documents = can("stock.voir") || can("livraisons.confirmer") || can("achats.receptionner")
  const tabs = [
    { label: "Stock", href: "stock", on: path === "stock", ok: can("stock.voir") },
    { label: "Catalogue", href: "stock/produits", on: path.startsWith("stock/produits"), ok: can("produits.voir") },
    { label: "Dépôts", href: "stock/entrepots", on: path.startsWith("stock/entrepots"), ok: can("stock.voir") },
    { label: "Mouvements", href: "stock/mouvements", on: path === "stock/mouvements" || path.startsWith("stock/pertes"), ok: can("stock.voir") },
    { label: "Opérations", href: "stock/operations", on: path.startsWith("stock/operations") || path.startsWith("stock/inventaire") || path === "stock/mouvements/nouveau", ok: can("stock.voir") },
    { label: "Documents", href: "stock/documents", on: path.startsWith("stock/documents"), ok: documents },
  ].filter(t => t.ok)
  const ops = [
    { label: "Réceptionner un achat", hint: "Depuis la commande fournisseur validée", href: "achats?reste=1", icon: PackagePlus, ok: can("achats.receptionner") },
    { label: "Transfert entre dépôts", hint: "Départ, puis réception à l'arrivée", href: "stock/operations?onglet=transferts&nouveau=1", icon: ArrowLeftRight, ok: can("stock.transfert") },
    { label: "Inventaire", hint: "Comptage, justification, validation par un autre Admin", href: "stock/inventaire?nouveau=1", icon: ClipboardList, ok: can("stock.inventaire") },
    { label: "Consommation interne", hint: "Véhicule, équipement ou service", href: "stock/operations?onglet=consommations&nouveau=1", icon: Wrench, ok: can("stock.mouvement_manuel") },
    { label: "Retour client", hint: "Depuis une facture livrée", href: "stock/operations?onglet=retours_client&nouveau=1", icon: Undo2, ok: can("stock.retour_saisir") },
    { label: "Retour fournisseur", hint: "Depuis une réception", href: "stock/operations?onglet=retours_fournisseur&nouveau=1", icon: Truck, ok: can("stock.retour_saisir") },
    { label: "Casse, perte ou rebut", hint: "Constat et photo, validation par un Admin", href: "stock/operations?onglet=rebut&nouveau=1", icon: Trash2, ok: can("stock.retour_saisir") },
    { label: "Entrée ou sortie exceptionnelle", hint: "Motif et justificatif, validation par un Admin", href: "stock/operations?onglet=exceptionnels&nouveau=1", icon: SlidersHorizontal, ok: can("stock.mouvement_manuel") },
  ].filter(o => o.ok)
  return (
    <div className="flex items-end justify-between gap-3 border-b border-gray-200">
      <nav aria-label="Stock" className="flex overflow-x-auto">
        {tabs.map(t => (
          <Link key={t.href} href={`/${locale}/${t.href}`} aria-current={t.on ? "page" : undefined}
            className={cn("px-4 py-3 text-sm font-semibold border-b-2 -mb-px whitespace-nowrap", t.on ? "border-blue-600 text-blue-700" : "border-transparent text-gray-500 hover:text-gray-800")}>{t.label}</Link>
        ))}
      </nav>
      {ops.length > 0 && (
        <div className="relative pb-2 flex-shrink-0">
          <button type="button" aria-expanded={open} aria-haspopup="menu" onClick={() => setOpen(!open)} className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg bg-blue-600 text-white shadow-sm hover:bg-blue-500">
            <Plus className="w-4 h-4" /> Nouvelle opération <ChevronDown className="w-4 h-4" />
          </button>
          {open && (
            <>
              <div className="fixed inset-0 z-30" onClick={() => setOpen(false)} />
              <div role="menu" className="absolute right-0 z-40 mt-1 w-80 bg-white border border-gray-200 rounded-xl shadow-lg py-1.5">
                {ops.map(o => (
                  <Link key={o.href} role="menuitem" href={`/${locale}/${o.href}`} onClick={() => setOpen(false)} className="flex items-start gap-3 px-4 py-2 hover:bg-blue-50">
                    <o.icon className="w-4 h-4 mt-0.5 text-gray-500" />
                    <span><span className="block text-sm font-medium text-gray-900">{o.label}</span><span className="block text-xs text-gray-500">{o.hint}</span></span>
                  </Link>
                ))}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  )
}

export function StockTitle({ title, subtitle, children }: { title: string; subtitle?: React.ReactNode; children?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div><h1 className="text-2xl font-bold text-gray-900">{title}</h1>{subtitle && <p className="text-sm text-gray-500 mt-0.5">{subtitle}</p>}</div>
      {children && <div className="flex gap-2">{children}</div>}
    </div>
  )
}
