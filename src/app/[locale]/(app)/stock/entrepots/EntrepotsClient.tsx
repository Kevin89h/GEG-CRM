"use client"

import { useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { ChevronRight, PackageX, Plus, Truck, Warehouse } from "lucide-react"
import { Button } from "@/components/ui/Button"
import { StockTitle } from "@/components/stock/StockNav"
import { DepotFormModal } from "@/components/stock/DepotDialogs"
import { usePerms } from "@/components/PermissionsProvider"
import { useSticky } from "@/lib/use-sticky"
import { cn } from "@/lib/utils"

export interface DepotCard { id: string; kind: string; active: boolean; place: string }
type Filter = "actifs" | "inactifs" | "tous"

export default function EntrepotsClient({ cards, locale }: { cards: DepotCard[]; locale: string }) {
  const router = useRouter()
  const { can } = usePerms()
  const [filter, setFilter] = useSticky<Filter>("stock/entrepots/filtre", "actifs")
  const [creating, setCreating] = useState(false)
  const depots = cards.filter(r => r.kind === "physical"), special = cards.filter(r => r.kind !== "physical")
  const FILTERS: { key: Filter; label: string; rows: DepotCard[] }[] = [
    { key: "actifs", label: "Actifs", rows: depots.filter(d => d.active) }, { key: "inactifs", label: "Inactifs", rows: depots.filter(d => !d.active) }, { key: "tous", label: "Tous", rows: depots },
  ]
  const shown = FILTERS.find(f => f.key === filter)?.rows ?? depots
  const card = "group flex items-center gap-4 bg-white rounded-xl border border-gray-200 shadow-sm p-5 hover:border-blue-400 hover:shadow focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"

  return (
    <div className="space-y-4">
      <StockTitle title="Dépôts" subtitle="Choisissez un dépôt pour voir son stock, ses mouvements et ses opérations.">
        {can("stock.entrepots") && <Button onClick={() => setCreating(true)}><Plus className="w-4 h-4" /> Nouveau dépôt</Button>}
      </StockTitle>
      <div role="group" aria-label="Statut des dépôts" className="flex gap-1">
        {FILTERS.map(f => <button key={f.key} type="button" aria-pressed={filter === f.key} onClick={() => setFilter(f.key)} className={cn("px-3.5 py-2 text-sm font-medium rounded-lg", filter === f.key ? "bg-blue-50 text-blue-700" : "text-gray-600 hover:bg-gray-50")}>{f.label} ({f.rows.length})</button>)}
      </div>
      {!shown.length && <p className="bg-white rounded-xl border border-gray-200 px-5 py-10 text-center text-sm text-gray-500">{filter === "inactifs" ? "Aucun dépôt inactif." : "Aucun dépôt."}</p>}
      <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {shown.map(d => (
          <Link key={d.id} href={`/${locale}/stock/entrepots/${d.id}`} data-testid="depot-card" className={card}>
            <span className={cn("w-12 h-12 rounded-xl flex items-center justify-center flex-shrink-0", d.active ? "bg-blue-50 text-blue-600" : "bg-gray-100 text-gray-400")}><Warehouse className="w-6 h-6" aria-hidden="true" /></span>
            <span className="min-w-0 flex-1"><span className="block text-lg font-semibold text-gray-900">Dépôt</span><span className="block text-sm text-gray-600">{d.place}</span>
              {!d.active && <span className="inline-block mt-1 px-2 py-0.5 rounded text-xs font-medium bg-gray-100 text-gray-600">Inactif</span>}</span>
            <ChevronRight className="w-5 h-5 text-gray-300 group-hover:text-blue-500" aria-hidden="true" />
          </Link>
        ))}
      </div>
      {filter !== "inactifs" && special.length > 0 && (
        <section className="space-y-2 pt-2">
          <h2 className="text-sm font-semibold text-gray-700">Emplacements particuliers</h2>
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {special.map(d => (
              <Link key={d.id} href={`/${locale}/stock/entrepots/${d.id}`} className={cn(card, "py-3")}>
                {d.kind === "isolated" ? <PackageX className="w-5 h-5 text-amber-600 flex-shrink-0" aria-hidden="true" /> : <Truck className="w-5 h-5 text-gray-500 flex-shrink-0" aria-hidden="true" />}
                <span className="min-w-0 flex-1 text-sm"><span className="block font-medium text-gray-900">{d.place}</span>
                  <span className="block text-xs text-gray-500">{d.kind === "isolated" ? "Marchandises endommagées ou à contrôler, hors stock disponible" : "Du fournisseur au client, sans passer par un dépôt"}</span></span>
                <ChevronRight className="w-5 h-5 text-gray-300 group-hover:text-blue-500" aria-hidden="true" />
              </Link>
            ))}
          </div>
        </section>
      )}
      {creating && <DepotFormModal value={{ id: null, name: "", city: "", address: "", confirmed: false }} onClose={() => setCreating(false)} onSaved={(_, id) => { setCreating(false); if (id) router.push(`/${locale}/stock/entrepots/${id}`) }} />}
    </div>
  )
}
