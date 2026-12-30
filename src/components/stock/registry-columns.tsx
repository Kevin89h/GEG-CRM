"use client"

import Link from "next/link"
import type { Column } from "@/components/ui/DataTable"
import type { RegistryRow } from "@/lib/stock-registry"

const link = "font-medium text-blue-700 hover:underline"
const n = (v: number) => v.toLocaleString("fr", { maximumFractionDigits: 2 })
const time = (s: string) => new Date(s).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit", timeZone: "Africa/Conakry" })

/** Same columns in the register and in the stock card of a product: only the product and the balance change. */
export function registryColumns(opt: { locale: string; currency: string; seeValue: boolean; card?: { balance: string; valueOf: (r: RegistryRow) => number } }): Column<RegistryRow>[] {
  const card = opt.card
  return [
    { key: "reference", label: "Référence", value: r => [r.reference, r.docType].filter(Boolean).join(" - "),
      render: r => <span>{r.reference && r.docHref ? <Link className={`${link} whitespace-nowrap`} href={r.docHref}>{r.reference}</Link> : <span className="text-gray-700">{r.reference ?? "Sans référence"}</span>}<span className="block text-xs text-gray-500">{r.docType}</span></span> },
    { key: "at", label: "Date", type: "date", value: r => r.at, render: r => <span className="whitespace-nowrap">{new Date(r.at).toLocaleDateString("fr-FR", { timeZone: "Africa/Conakry" })}<span className="block text-xs text-gray-500">{time(r.at)}</span></span> },
    ...(card ? [] : [{ key: "product", label: "Produit", value: (r: RegistryRow) => [r.code, r.product].filter(Boolean).join(" - "),
      render: (r: RegistryRow) => <span><Link className={link} href={`/${opt.locale}/stock/produits/${r.productId}?onglet=fiche`}>{r.code ?? "Sans code"}</Link><span className="block text-xs text-gray-600">{r.product}</span></span> }]),
    { key: "type", label: "Type", type: "list", value: r => r.type },
    { key: "origin", label: "Origine", type: "list", hint: "Pour un ajustement de stock : inventaire physique ou ajustement ponctuel", value: r => r.origin, render: r => r.origin ?? <span className="text-gray-300">-</span> },
    { key: "depot", label: "Dépôt", type: "list", value: r => r.depot },
    { key: "entree", label: "Entrée", type: "number", total: true, value: r => r.entree, render: r => r.entree == null ? <span className="text-gray-300">-</span> : <span className="text-emerald-700 font-medium">{n(r.entree)}</span> },
    { key: "sortie", label: "Sortie", type: "number", total: true, value: r => r.sortie, render: r => r.sortie == null ? r.inconnu != null ? <span className="text-amber-700" title="Ancien ajustement dont le sens n'a pas été enregistré : compté ni en entrée ni en sortie">{n(r.inconnu)} (sens inconnu)</span> : <span className="text-gray-300">-</span> : <span className="text-red-700 font-medium">{n(r.sortie)}</span> },
    card ? { key: "solde", label: card.balance, type: "number", value: card.valueOf, render: r => <span className="font-semibold">{n(card.valueOf(r))}</span> }
      : { key: "solde", label: "Stock du dépôt après", type: "number", hint: "Stock de ce produit dans ce dépôt après le mouvement", value: r => r.solde },
    ...(opt.seeValue ? [
      { key: "unitCost", label: `Coût unitaire (${opt.currency})`, type: "number" as const, hint: "Coût enregistré au moment du mouvement", value: (r: RegistryRow) => r.unitCost == null ? null : Math.round(r.unitCost * 100) / 100, render: (r: RegistryRow) => r.unitCost == null ? <span className="text-gray-400 text-xs">{r.type.startsWith("Transfert") ? "Sans effet" : "Non valorisé"}</span> : n(r.unitCost) },
      { key: "amount", label: `Montant (${opt.currency})`, type: "number" as const, total: !card, value: (r: RegistryRow) => r.amount == null ? null : Math.round(r.amount) },
    ] : []),
    { key: "linked", label: "Pièce liée", hint: "Commande fournisseur, facture ou devis à l'origine du mouvement", value: r => r.linked, render: r => r.linked ? r.linkedHref ? <Link className={link} href={r.linkedHref}>{r.linked}</Link> : r.linked : <span className="text-gray-300">-</span> },
    { key: "tiers", label: "Tiers", value: r => r.tiers },
    { key: "user", label: "Saisi par", type: "list", value: r => r.user },
    ...(card ? [{ key: "detail", label: "Détail", value: (r: RegistryRow) => r.detail, render: (r: RegistryRow) => <span className="text-xs text-gray-600">{r.detail ?? "-"}</span> }] : []),
  ]
}
