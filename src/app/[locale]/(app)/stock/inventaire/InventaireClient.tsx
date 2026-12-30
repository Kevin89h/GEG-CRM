"use client"

import { useState } from "react"
import { useParams, useRouter } from "next/navigation"
import Link from "next/link"
import { AlertTriangle, ClipboardCheck, SlidersHorizontal, X } from "lucide-react"
import { Button } from "@/components/ui/Button"
import { DataTable } from "@/components/ui/DataTable"
import { ProductSelect, productText, type PickProduct } from "@/components/purchase/ProductSelect"
import { StockTitle } from "@/components/stock/StockNav"
import { usePerms } from "@/components/PermissionsProvider"
import { stockOp } from "@/lib/stock-ops-client"
import { SESSION_KIND, sessionStatus } from "@/lib/inventory-labels"

export interface Session {
  id: string; number: string | null; warehouse: string; kind: string; period: string | null; scope: string; status: string
  createdBy: string; createdAt: string; validatedBy: string | null; validatedAt: string | null; notes: string | null; cancelledBy: string | null; cancelReason: string | null
}
interface Props {
  warehouses: { id: string; name: string }[]
  products: PickProduct[]
  openNew: boolean; initialProduct: string | null; initialDepot: string
  sessions: Session[]
  missingMonthly: string[]
}


export default function InventaireClient({ warehouses, products, sessions, missingMonthly, openNew, initialProduct, initialDepot }: Props) {
  const router = useRouter()
  const { locale } = useParams() as { locale: string }
  const { can } = usePerms()
  const canCount = can("stock.inventaire")
  const canValidate = can("stock.inventaire_valider")
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  // ouverture
  const [wh, setWh] = useState(initialDepot)   // chosen by the user (AR-17), here or on the sheet of the depot
  const [opening, setOpening] = useState(openNew)
  const [kind, setKind] = useState(initialProduct ? "intermediaire" : "mensuel")
  const [scope, setScope] = useState(initialProduct ? "partiel" : "complet")
  const [picked, setPicked] = useState<string[]>(initialProduct ? [initialProduct] : [])

  const go = (id?: string) => router.push(`/${locale}/stock/inventaire${id ? `?session=${id}` : ""}`)
  async function run(action: string, data: Record<string, unknown>, after?: (d: Record<string, unknown>) => void) {
    setBusy(true); setError(null)
    const r = await stockOp(action, data)
    setBusy(false)
    if (!r.ok) { setError(r.error); return false }
    after?.(r.data); router.refresh(); return true
  }

    const field = "w-full mt-1 px-3 py-2 text-sm font-normal border border-gray-200 rounded-lg bg-white"
    return (
      <div className="space-y-4">
        <StockTitle title="Inventaires" subtitle="Comptages physiques, contrôle des écarts et ajustements. Le stock ne change qu'à la validation par un autre Admin.">
          {canValidate && <Link href={`/${locale}/stock/inventaire/ajustement`} className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg border border-gray-200 bg-white text-gray-700 shadow-sm hover:bg-gray-50"><SlidersHorizontal className="w-4 h-4" /> Ajuster le stock</Link>}
          {canCount && !opening && <Button onClick={() => setOpening(true)}><ClipboardCheck className="w-4 h-4" /> Nouvel inventaire</Button>}
        </StockTitle>
        {missingMonthly.length > 0 && <p className="flex items-start gap-2 px-4 py-2.5 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 text-sm"><AlertTriangle className="w-4 h-4 mt-0.5" /> Inventaire mensuel non validé ce mois-ci : {missingMonthly.join(", ")}.</p>}
        {canCount && opening && (
          <section className="bg-white rounded-xl border border-gray-200 shadow-sm p-5 space-y-4 text-sm font-medium text-gray-700">
            <div className="flex justify-between"><h2 className="font-semibold text-gray-900 text-base">Nouvel inventaire</h2><button type="button" aria-label="Fermer" onClick={() => setOpening(false)} className="text-gray-400 hover:text-gray-700"><X className="w-5 h-5" /></button></div>
            <div className="grid sm:grid-cols-3 gap-4">
              <label>Dépôt<select className={field} value={wh} onChange={e => setWh(e.target.value)}><option value="">Choisir un dépôt…</option>{warehouses.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</select></label>
              <label>Type<select className={field} value={kind} onChange={e => setKind(e.target.value)}><option value="mensuel">Mensuel (obligatoire)</option><option value="intermediaire">Intermédiaire</option></select></label>
              <label>Produits à compter<select className={field} value={scope} onChange={e => setScope(e.target.value)}><option value="complet">Tout le dépôt</option><option value="partiel">Produits choisis</option></select></label>
            </div>
            {scope === "partiel" && <div className="space-y-2">
              <ProductSelect label="Ajouter un produit" products={products.filter(p => !picked.includes(p.id))} value={null} onPick={p => setPicked(x => [...x, p.id])} />
              <ul className="font-normal divide-y divide-gray-100">{picked.map(id => { const p = products.find(x => x.id === id); return <li key={id} className="flex justify-between py-1.5"><span>{p && productText(p)}</span><button type="button" aria-label="Retirer" className="text-gray-400 hover:text-red-600" onClick={() => setPicked(x => x.filter(i => i !== id))}><X className="w-4 h-4" /></button></li> })}</ul></div>}
            {error && <p role="alert" className="font-normal text-red-700 bg-red-50 rounded-lg px-3 py-2">{error}</p>}
            <p className="font-normal text-gray-600">Le stock du CRM reste masqué pendant le comptage. Il s&apos;affiche après la soumission, pour contrôler les écarts.</p>
            <div className="flex justify-end"><Button disabled={busy || !wh || (scope === "partiel" && !picked.length)} onClick={() => run("inventaire.ouvrir", { warehouse_id: wh, kind, scope, products: scope === "partiel" ? picked : null }, d => go(d.session_id as string))}>Commencer le comptage</Button></div>
          </section>
        )}
        <DataTable name="inventaires" rows={sessions} rowKey={s => s.id} initialSort={{ key: "at", dir: "desc" }} empty="Aucun inventaire" columns={[
          { key: "number", label: "Référence", value: s => s.number ?? (["annule"].includes(s.status) ? "Sans numéro" : "En cours"), render: s => <span><Link className="font-medium text-blue-700 hover:underline" href={`/${locale}/stock/inventaire?session=${s.id}`}>{s.number ?? (s.status === "annule" ? "Sans numéro" : "En cours")}</Link><span className="block text-xs text-gray-500">{s.kind === "ajustement" ? "PV d'ajustement" : "PV d'inventaire"}</span></span> },
          { key: "at", label: "Ouvert le", type: "date", value: s => s.createdAt },
          { key: "warehouse", label: "Dépôt", type: "list", value: s => s.warehouse },
          { key: "kind", label: "Type", type: "list", value: s => SESSION_KIND[s.kind] ?? s.kind },
          { key: "scope", label: "Produits", type: "list", value: s => s.scope === "partiel" ? "Choisis" : "Tout le dépôt" },
          { key: "by", label: "Ouvert par", type: "list", value: s => s.createdBy },
          { key: "validated", label: "Validé par", type: "list", value: s => s.validatedBy },
          { key: "validatedAt", label: "Validé le", type: "date", value: s => s.validatedAt },
          { key: "status", label: "Statut", type: "list", value: s => sessionStatus(s.kind, s.status).label, render: s => <span className={`px-2 py-0.5 rounded text-xs font-medium whitespace-nowrap ${sessionStatus(s.kind, s.status).cls}`}>{sessionStatus(s.kind, s.status).label}</span> },
        ]} />
      </div>
    )
}
