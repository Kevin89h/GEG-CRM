"use client"

import { InfoTip } from "@/components/ui/InfoTip"
import { useState } from "react"
import Link from "next/link"
import { usePathname } from "next/navigation"
import { ArrowDownUp, ArrowLeftRight, Boxes, ChevronDown, ClipboardCheck, ClipboardList, FileText, ListChecks, Package, PackagePlus, Plus, SlidersHorizontal, Trash2, Truck, Undo2, Warehouse, Wrench } from "lucide-react"
import { usePerms } from "@/components/PermissionsProvider"
import { cn } from "@/lib/utils"

/**
 * Stock sections as buttons with their icon (GEG 30/12/2026), and one menu for every operation the user may start.
 * Mouvements = what was really moved; Opérations = what is to do, under way or waiting for a validation;
 * Inventaires = physical counts, gaps and adjustments.
 */
export default function StockNav({ locale }: { locale: string }) {
  const { can } = usePerms()
  const path = usePathname().replace(`/${locale}/`, "")
  const [open, setOpen] = useState(false)
  const documents = can("stock.voir") || can("livraisons.confirmer") || can("achats.receptionner")
  const tabs = [
    { label: "Stock", hint: "Quantités par produit et par dépôt", icon: Boxes, href: "stock", on: path === "stock", ok: can("stock.voir") },
    { label: "Catalogue", hint: "Fiches produits", icon: Package, href: "stock/produits", on: path.startsWith("stock/produits"), ok: can("produits.voir") },
    { label: "Dépôts", hint: "Lieux de stockage", icon: Warehouse, href: "stock/entrepots", on: path.startsWith("stock/entrepots"), ok: can("stock.voir") },
    { label: "Mouvements", hint: "Historique des entrées, sorties, transferts et ajustements réalisés", icon: ArrowDownUp, href: "stock/mouvements", on: path === "stock/mouvements", ok: can("stock.voir") },
    { label: "Inventaires", hint: "Comptages physiques, écarts et ajustements", icon: ClipboardList, href: "stock/inventaire", on: path.startsWith("stock/inventaire"), ok: can("stock.inventaire") || can("stock.inventaire_valider") },
    { label: "Opérations", hint: "À effectuer, en cours ou à valider", icon: ListChecks, href: "stock/operations", on: path.startsWith("stock/operations"), ok: can("stock.voir") },
    { label: "Documents", hint: "Bons et procès-verbaux", icon: FileText, href: "stock/documents", on: path.startsWith("stock/documents"), ok: documents },
  ].filter(t => t.ok)
  const ops = [
    { label: "Réceptionner un achat", hint: "Depuis la commande fournisseur validée", href: "achats?reste=1", icon: PackagePlus, ok: can("achats.receptionner") },
    { label: "Transfert entre dépôts", hint: "Départ, puis réception à l'arrivée", href: "stock/operations?onglet=transferts&nouveau=1", icon: ArrowLeftRight, ok: can("stock.transfert") },
    { label: "Compter un dépôt", hint: "Inventaire physique, sans voir le stock du CRM", href: "stock/inventaire?nouveau=1", icon: ClipboardCheck, ok: can("stock.inventaire") },
    { label: "Ajuster le stock", hint: "Quantité constatée et motif, validation par un autre Admin", href: "stock/inventaire/ajustement", icon: SlidersHorizontal, ok: can("stock.inventaire_valider") },
    { label: "Consommation interne", hint: "Véhicule, équipement ou service", href: "stock/operations?onglet=consommations&nouveau=1", icon: Wrench, ok: can("stock.mouvement_manuel") },
    { label: "Retour client", hint: "Depuis une facture livrée", href: "stock/operations?onglet=retours_client&nouveau=1", icon: Undo2, ok: can("stock.retour_saisir") },
    { label: "Retour fournisseur", hint: "Depuis une réception", href: "stock/operations?onglet=retours_fournisseur&nouveau=1", icon: Truck, ok: can("stock.retour_saisir") },
    { label: "Casse, perte ou rebut", hint: "Constat et photo, validation par un Admin", href: "stock/operations?onglet=rebut&nouveau=1", icon: Trash2, ok: can("stock.retour_saisir") },
    { label: "Entrée ou sortie exceptionnelle", hint: "Motif et justificatif, validation par un Admin", href: "stock/operations?onglet=exceptionnels&nouveau=1", icon: SlidersHorizontal, ok: can("stock.mouvement_manuel") },
  ].filter(o => o.ok)
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <nav aria-label="Stock" className="grid grid-cols-4 gap-1.5 w-full sm:flex sm:flex-wrap sm:w-auto">
        {tabs.map(t => (
          <Link key={t.href} href={`/${locale}/${t.href}`} title={t.hint} aria-current={t.on ? "page" : undefined}
            className={cn("flex flex-col sm:flex-row items-center justify-center gap-1 sm:gap-2 px-1 sm:px-3 py-2 text-[11px] sm:text-sm font-medium rounded-lg border whitespace-nowrap transition-colors",
              t.on ? "bg-blue-50 border-blue-300 text-blue-700" : "bg-white border-gray-200 text-gray-700 hover:bg-gray-50 hover:border-gray-300")}>
            <t.icon className={cn("w-4 h-4", t.on ? "text-blue-600" : "text-gray-500")} aria-hidden="true" />{t.label}
          </Link>
        ))}
      </nav>
      {ops.length > 0 && (
        <div className="relative w-full sm:w-auto flex-shrink-0">
          <button type="button" aria-expanded={open} aria-haspopup="menu" onClick={() => setOpen(!open)} className="inline-flex items-center justify-center gap-2 w-full sm:w-auto px-4 py-2 text-sm font-medium rounded-lg bg-blue-600 text-white shadow-sm hover:bg-blue-500">
            <Plus className="w-4 h-4" /> Nouvelle opération <ChevronDown className="w-4 h-4" />
          </button>
          {open && (
            <>
              <div className="fixed inset-0 z-30" onClick={() => setOpen(false)} />
              <div role="menu" className="absolute right-0 left-0 sm:left-auto z-40 mt-1 sm:w-80 max-h-[70vh] overflow-y-auto bg-white border border-gray-200 rounded-xl shadow-lg py-1.5">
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

/** Title of a stock page. `subtitle`: only what is needed to read the data (company, period, restriction). `info`: secondary explanation, behind the information icon. */
export function StockTitle({ title, subtitle, info, children }: { title: string; subtitle?: React.ReactNode; info?: string; children?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div><div className="flex items-center gap-1"><h1 className="text-2xl font-bold text-gray-900">{title}</h1>{info && <InfoTip text={info} />}</div>{subtitle && <p className="text-sm text-gray-500 mt-0.5">{subtitle}</p>}</div>
      {children && <div className="flex flex-wrap gap-2">{children}</div>}
    </div>
  )
}
