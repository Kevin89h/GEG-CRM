"use client"

import { InfoTip } from "@/components/ui/InfoTip"
import { useMemo } from "react"
import { DataTable } from "@/components/ui/DataTable"
import { StockTitle } from "@/components/stock/StockNav"
import { registryColumns } from "@/components/stock/registry-columns"
import type { RegistryRow } from "@/lib/stock-registry"

const DEPOT = (r: RegistryRow[]) => r.reduce((s, x) => ({ e: s.e + (x.entree ?? 0), o: s.o + (x.sortie ?? 0), u: s.u + (x.inconnu ? 1 : 0) }), { e: 0, o: 0, u: 0 })

export default function MouvementsClient({ rows, locale, company, currency, seeValue }: { rows: RegistryRow[]; locale: string; company: string; currency: string; seeValue: boolean }) {
  const columns = useMemo(() => registryColumns({ locale, currency, seeValue }), [locale, currency, seeValue])
  const first = rows[0]?.at
  return (
    <div className="space-y-4">
      <StockTitle title="Mouvements" subtitle={`${company}${first ? ` · depuis le ${new Date(first).toLocaleDateString("fr-FR", { timeZone: "Africa/Conakry" })}` : ""}`}
        info="Opérations validées, à l'heure de Conakry. Un transfert figure au départ et à l'arrivée. Ce registre ne se modifie pas." />
      <DataTable name="mouvements-de-stock" rows={rows} rowKey={r => r.id} columns={columns} initialSort={{ key: "at", dir: "desc" }} searchPlaceholder="Référence, produit, tiers…" empty="Aucun mouvement"
        summary={list => { const t = DEPOT(list); return (
          <p className="text-sm text-gray-700"><strong>{list.length.toLocaleString("fr")}</strong> mouvements · Entrées : <strong>{t.e.toLocaleString("fr")}</strong> · Sorties : <strong>{t.o.toLocaleString("fr")}</strong>
            {t.u > 0 && <><span className="text-amber-800"> · {t.u} ancien{t.u > 1 ? "s" : ""} ajustement{t.u > 1 ? "s" : ""} non compté{t.u > 1 ? "s" : ""}</span><InfoTip text="Leur sens (entrée ou sortie) n'a pas été enregistré à l'époque : ils ne figurent dans aucun des deux totaux." /></>}</p>) }}
        expand={r => <dl className="px-6 py-3 text-sm flex flex-wrap gap-x-10 gap-y-1"><div><dt className="text-xs text-gray-500">Détail</dt><dd>{r.detail ?? "Aucun"}</dd></div><div><dt className="text-xs text-gray-500">Conditionnement</dt><dd>{r.packaging ?? "Non renseigné"}</dd></div></dl>} />
    </div>
  )
}
