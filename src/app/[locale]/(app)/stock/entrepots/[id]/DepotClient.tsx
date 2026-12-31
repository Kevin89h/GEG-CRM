"use client"

import { useMemo, useState } from "react"
import Link from "next/link"
import { ArrowLeftRight, ClipboardCheck, MapPin, Pencil, Power, SlidersHorizontal, Warehouse } from "lucide-react"
import { Button } from "@/components/ui/Button"
import { DataTable, type Column } from "@/components/ui/DataTable"
import { registryColumns } from "@/components/stock/registry-columns"
import { DepotFormModal, DepotToggleModal } from "@/components/stock/DepotDialogs"
import { TodoTable } from "@/components/stock/TodoTable"
import { usePerms } from "@/components/PermissionsProvider"
import { useSticky } from "@/lib/use-sticky"
import { SESSION_KIND, sessionStatus } from "@/lib/inventory-labels"
import type { RegistryRow } from "@/lib/stock-registry"
import type { TodoRow } from "@/lib/stock-todo"
import { cn } from "@/lib/utils"

export interface DepotProduct { id: string; code: string | null; name: string; brand: string | null; packaging: string | null; category: string | null; quantity: number }
export interface DepotSession { id: string; number: string | null; kind: string; period: string | null; status: string; by: string; at: string; validatedBy: string | null; validatedAt: string | null }
interface Props {
  locale: string; currency: string; seeValue: boolean
  depot: { id: string; name: string; city: string | null; kind: string; active: boolean; label: string; place: string; address: string | null }
  products: DepotProduct[]; serviceUnits: number; moves: RegistryRow[]; todo: TodoRow[]; sessions: DepotSession[] | null
}
type Tab = "stock" | "mouvements" | "operations" | "inventaires"
const link = "font-medium text-blue-700 hover:underline"
const action = "inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg border border-gray-200 bg-white text-gray-700 shadow-sm hover:bg-gray-50"

export default function DepotClient({ locale, currency, seeValue, depot, products, serviceUnits, moves, todo, sessions }: Props) {
  const { can } = usePerms()   // display only: every action is checked again by the server and by the database
  const [kept, setTab] = useSticky<Tab>(`depot/${depot.id}/onglet`, "stock")
  const tab = kept === "inventaires" && !sessions ? "stock" : kept
  const [dialog, setDialog] = useState<"edit" | "toggle" | null>(null)
  const [done, setDone] = useState<string | null>(null)
  const physical = depot.kind === "physical", usable = physical && depot.active
  const units = products.reduce((s, p) => s + p.quantity, 0)
  const TABS: { key: Tab; label: string; count: number }[] = [
    { key: "stock", label: "Produits présents", count: products.length }, { key: "mouvements", label: "Mouvements", count: moves.length },
    { key: "operations", label: "Opérations en cours", count: todo.length }, ...(sessions ? [{ key: "inventaires" as const, label: "Inventaires", count: sessions.length }] : []),
  ]
  const productColumns = useMemo<Column<DepotProduct>[]>(() => [
    { key: "code", label: "Code", value: p => p.code, render: p => <Link className={cn(link, "whitespace-nowrap")} href={`/${locale}/stock/produits/${p.id}?onglet=stock&depot=${depot.id}`}>{p.code ?? "Sans code"}</Link> },
    { key: "name", label: "Produit", className: "min-w-[170px]", value: p => p.name }, { key: "brand", label: "Marque", type: "list", value: p => p.brand },
    { key: "packaging", label: "Conditionnement", type: "list", value: p => p.packaging }, { key: "category", label: "Catégorie", type: "list", value: p => p.category },
    { key: "quantity", label: "Quantité en stock", type: "number", total: true, value: p => p.quantity },
  ], [locale, depot.id])
  const moveColumns = useMemo(() => registryColumns({ locale, currency, seeValue }).filter(c => c.key !== "depot"), [locale, currency, seeValue])

  return (
    <div className="space-y-4">
      <section className="bg-white rounded-xl border border-gray-200 shadow-sm p-5 flex flex-wrap items-start gap-4">
        <span className={cn("w-12 h-12 rounded-xl flex items-center justify-center flex-shrink-0", depot.active ? "bg-blue-50 text-blue-600" : "bg-gray-100 text-gray-400")}><Warehouse className="w-6 h-6" aria-hidden="true" /></span>
        <div className="flex-1 min-w-[200px] space-y-1">
          <h1 className="text-2xl font-bold text-gray-900">{physical ? `Dépôt ${depot.place}` : depot.label}</h1>
          <p className="flex items-center gap-1.5 text-sm text-gray-600">
            {physical && <><MapPin className="w-4 h-4 text-gray-400" aria-hidden="true" />{depot.address ?? <span className="text-amber-700">Adresse à confirmer</span>}<span className="text-gray-300">·</span></>}
            <span className={cn("px-2 py-0.5 rounded text-xs font-medium", depot.active ? "bg-emerald-50 text-emerald-800" : "bg-gray-100 text-gray-600")}>{depot.active ? "Actif" : "Inactif"}</span></p>
          <p className="text-sm text-gray-600"><strong>{units.toLocaleString("fr")}</strong> unité(s) sur <strong>{products.length}</strong> produit(s)</p>
          {!depot.active && <p className="text-sm text-gray-500">Ce dépôt n&apos;est plus proposé pour les nouvelles opérations. Son historique reste consultable ici.</p>}
        </div>
        <div className="flex flex-wrap gap-2">
          {usable && can("stock.inventaire") && <Link className={action} href={`/${locale}/stock/inventaire?nouveau=1&depot=${depot.id}`}><ClipboardCheck className="w-4 h-4" /> Compter</Link>}
          {usable && can("stock.inventaire_valider") && <Link className={action} href={`/${locale}/stock/inventaire/ajustement?depot=${depot.id}`}><SlidersHorizontal className="w-4 h-4" /> Ajuster le stock</Link>}
          {usable && can("stock.transfert") && <Link className={action} href={`/${locale}/stock/operations?onglet=transferts&nouveau=1&depot=${depot.id}`}><ArrowLeftRight className="w-4 h-4" /> Transférer</Link>}
          {physical && can("stock.entrepots") && <>
            <Button variant="secondary" onClick={() => { setDone(null); setDialog("edit") }}><Pencil className="w-4 h-4" /> Modifier</Button>
            <Button variant="secondary" onClick={() => { setDone(null); setDialog("toggle") }}><Power className="w-4 h-4" /> {depot.active ? "Désactiver" : "Réactiver"}</Button></>}
        </div>
      </section>
      {done && <p role="status" className="text-sm text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-4 py-2.5">{done}</p>}
      <div role="tablist" className="flex flex-wrap gap-1">
        {TABS.map(t => <button key={t.key} type="button" role="tab" aria-selected={tab === t.key} onClick={() => setTab(t.key)} className={cn("px-3.5 py-2 text-sm font-medium rounded-lg", tab === t.key ? "bg-blue-50 text-blue-700" : "text-gray-600 hover:bg-gray-50")}>{t.label} ({t.count.toLocaleString("fr")})</button>)}
      </div>
      {tab === "stock" && <>
        <DataTable name={`depot-${depot.id}-produits`} rows={products} rowKey={p => p.id} columns={productColumns} initialSort={{ key: "name", dir: "asc" }} searchPlaceholder="Code, produit, marque…" empty="Aucun produit en stock ici" />
        {serviceUnits > 0 && <p className="text-xs text-gray-500">{serviceUnits.toLocaleString("fr")} ancienne(s) unité(s) enregistrée(s) sur des articles non suivis en stock ne sont pas comptées ici.</p>}</>}
      {tab === "mouvements" && <DataTable name={`depot-${depot.id}-mouvements`} rows={moves} rowKey={r => r.id} columns={moveColumns} initialSort={{ key: "at", dir: "desc" }} searchPlaceholder="Référence, produit, tiers…" empty="Aucun mouvement dans ce dépôt" />}
      {tab === "operations" && <TodoTable name={`depot-${depot.id}-operations`} rows={todo} empty="Aucune opération en cours dans ce dépôt" />}
      {tab === "inventaires" && sessions && <DataTable name={`depot-${depot.id}-inventaires`} rows={sessions} rowKey={s => s.id} initialSort={{ key: "at", dir: "desc" }} empty="Aucun inventaire dans ce dépôt" columns={[
        { key: "number", label: "Référence", value: s => s.number ?? "Sans numéro", render: s => <Link className={link} href={`/${locale}/stock/inventaire?session=${s.id}`}>{s.number ?? "Sans numéro"}</Link> },
        { key: "kind", label: "Type", type: "list", value: s => SESSION_KIND[s.kind] ?? s.kind }, { key: "at", label: "Ouvert le", type: "date", value: s => s.at }, { key: "by", label: "Ouvert par", type: "list", value: s => s.by },
        { key: "validatedBy", label: "Validé par", type: "list", value: s => s.validatedBy }, { key: "validatedAt", label: "Validé le", type: "date", value: s => s.validatedAt },
        { key: "status", label: "Statut", type: "list", value: s => sessionStatus(s.kind, s.status).label, render: s => <span className={cn("px-2 py-0.5 rounded text-xs font-medium whitespace-nowrap", sessionStatus(s.kind, s.status).cls)}>{sessionStatus(s.kind, s.status).label}</span> },
      ]} />}
      {dialog === "edit" && <DepotFormModal value={{ id: depot.id, name: depot.name, city: depot.city ?? "", address: depot.address ?? "", confirmed: !!depot.address }} onClose={() => setDialog(null)} onSaved={m => { setDialog(null); setDone(m) }} />}
      {dialog === "toggle" && <DepotToggleModal id={depot.id} label={depot.label} active={depot.active} onClose={() => setDialog(null)} onSaved={m => { setDialog(null); setDone(m) }} />}
    </div>
  )
}
