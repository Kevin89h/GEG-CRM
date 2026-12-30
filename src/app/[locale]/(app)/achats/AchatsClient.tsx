"use client"

import Link from "next/link"
import { useParams } from "next/navigation"
import { Plus } from "lucide-react"
import { DataTable, dateFr, type Column } from "@/components/ui/DataTable"
import { StagePill } from "@/components/purchase/StageBar"
import { usePerms } from "@/components/PermissionsProvider"
import { formatCurrency } from "@/lib/utils"
import CurrencyAmounts, { type FxInfo } from "@/components/finance/CurrencyAmounts"

export interface PurchaseRow {
  id: string; number: string; supplier: string; stage: string; currency: string; orderDate: string | null; expectedDate: string | null; late: boolean
  ordered: number; received: number; remaining: number; total: number | null; totalIsHt: boolean; invoiced: number | null; paid: number | null; due: number | null
  invoices: { id: string; number: string; otherCurrency: boolean }[]
}

export default function AchatsClient({ rows, prices, seeInvoices, toReceive = false, fx }: { rows: PurchaseRow[]; prices: boolean; seeInvoices: boolean; toReceive?: boolean; fx?: FxInfo }) {
  const { locale } = useParams<{ locale: string }>()
  const { can } = usePerms()
  const money = (v: number | null, r: PurchaseRow) => (v == null ? "-" : formatCurrency(v, r.currency))
  const open = rows.filter(r => r.remaining > 0)
  // balance of the recorded supplier invoices, one amount per currency (never added together)
  const toPay: Record<string, number> = {}
  for (const r of rows) if (r.due) toPay[r.currency] = (toPay[r.currency] ?? 0) + r.due
  const columns: Column<PurchaseRow>[] = [
    { key: "number", label: "Référence", value: r => r.number, render: r => <Link className="font-medium text-blue-700 hover:underline whitespace-nowrap" href={`/${locale}/achats/${r.id}`}>{r.number}</Link> },
    { key: "supplier", label: "Fournisseur", value: r => r.supplier },
    { key: "date", label: "Date de commande", type: "date", value: r => r.orderDate },
    { key: "stage", label: "Statut", type: "list", value: r => r.stage, render: r => <StagePill label={r.stage} /> },
    { key: "received", label: "Reçu / commandé", type: "text", align: "right", hint: "Conditionnements reçus sur conditionnements commandés", value: r => `${r.received.toLocaleString("fr")} / ${r.ordered.toLocaleString("fr")}` },
    { key: "remaining", label: "Reste à recevoir", type: "number", value: r => r.remaining },
    { key: "expected", label: "Arrivée prévue", type: "date", value: r => r.expectedDate, render: r => <span className={r.late ? "text-amber-700 font-medium" : ""}>{dateFr(r.expectedDate)}{r.late && <span className="block text-xs">En retard</span>}</span> },
    ...(prices ? [
      { key: "total", label: "Montant fournisseur", type: "number", hint: "Marchandises, remise déduite, et frais facturés par le fournisseur. HT tant que le régime fiscal n'est pas précisé.", value: r => r.total,
        render: r => <span className="whitespace-nowrap">{money(r.total, r)}<span className="ml-1 text-xs text-gray-400">{r.totalIsHt ? "HT" : "TTC"}</span></span> } as Column<PurchaseRow>] : []),
    ...(seeInvoices ? [
      { key: "paid", label: "Payé", type: "number", hint: "Paiements enregistrés sur les factures fournisseur rattachées", value: r => (r.invoices.length ? r.paid : null), render: r => <span className="whitespace-nowrap">{r.invoices.length ? money(r.paid, r) : <span className="text-gray-300">-</span>}</span> } as Column<PurchaseRow>,
      { key: "due", label: "Solde à payer", type: "number", hint: "Factures fournisseur rattachées, moins leurs paiements. Sans facture enregistrée, aucune dette n'est affichée.", value: r => (r.invoices.length ? r.due : null),
        render: r => <span className={`whitespace-nowrap ${r.due ? "font-semibold text-gray-900" : ""}`}>{r.invoices.length ? money(r.due, r) : <span className="font-normal text-gray-400">Non facturé</span>}{r.invoices.some(i => i.otherCurrency) && <span className="block text-xs text-amber-700">+ facture dans une autre devise</span>}</span> } as Column<PurchaseRow>,
      { key: "invoices", label: "Factures", secondary: true, value: r => r.invoices.map(i => i.number).join(", "), render: r => <span className="space-x-1">{r.invoices.length ? r.invoices.map(i => <Link key={i.id} className="text-blue-700 hover:underline whitespace-nowrap" href={`/${locale}/comptabilite/factures-fournisseurs/${i.id}`}>{i.number}</Link>) : <span className="text-gray-300">-</span>}</span> } as Column<PurchaseRow>] : []),
  ]
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Commandes fournisseurs</h1>
          <p className="text-sm text-gray-500 mt-0.5">{rows.length} commande{rows.length > 1 ? "s" : ""} · {open.length} avec un reste à recevoir · {open.filter(r => r.late).length} en retard</p>
        </div>
        <div className="flex gap-2">
          {can("fournisseurs.voir") && <Link href={`/${locale}/achats/fournisseurs`} className="inline-flex items-center px-4 py-2 text-sm font-medium rounded-lg border border-gray-200 bg-white text-gray-700 hover:bg-gray-50">Fournisseurs</Link>}
          {can("achats.creer") && <Link href={`/${locale}/achats/nouveau`} className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-500"><Plus className="w-4 h-4" /> Nouvelle commande</Link>}
        </div>
      </div>
      {seeInvoices && Object.keys(toPay).length > 0 && <div data-testid="solde-fournisseurs" className="w-fit bg-white border border-gray-200 rounded-xl px-4 py-3"><p className="text-xs font-medium text-gray-500 mb-1">Solde à payer sur les factures fournisseur</p><CurrencyAmounts byCurrency={toPay} fx={fx} className="min-w-[13rem]" /></div>}
      {toReceive && <p className="text-sm text-gray-700 bg-blue-50 border border-blue-100 rounded-lg px-4 py-2.5">Commandes avec un reste à recevoir. Ouvrez une commande puis « Réceptionner ». <Link className="text-blue-700 hover:underline" href={`/${locale}/achats`}>Toutes les commandes</Link></p>}
      <DataTable initialFilters={toReceive ? { remaining: { min: "1" } } : {}} name="commandes-fournisseurs" columns={columns} rows={rows} rowKey={r => r.id} empty="Aucune commande fournisseur" />
    </div>
  )
}
