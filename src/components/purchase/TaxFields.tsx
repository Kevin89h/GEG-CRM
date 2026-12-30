"use client"

import type { TaxParam, TaxRegime } from "@/lib/purchase"

const field = "w-full px-3 py-2 text-sm border border-gray-200 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
export interface TaxValue { tax_regime: TaxRegime; tax_param_id: string; tax_justification: string }

/** What still prevents the validation of an order; null when its tax regime is complete. */
export function taxMissing(t: TaxValue, params: TaxParam[]): string | null {
  if (t.tax_regime === "a_preciser") return "Choisissez le régime fiscal : il est obligatoire pour valider la commande"
  if (t.tax_regime === "sans_taxe") return t.tax_justification.trim() ? null : "Commande sans taxe : indiquez la justification de l'exonération"
  const list = params.filter(p => p.nature === t.tax_regime)
  if (!list.length) return "Aucun taux confirmé par le comptable n'est enregistré pour ce régime : la commande peut rester en brouillon, mais pas être validée"
  return list.some(p => p.id === t.tax_param_id) ? null : "Choisissez le taux confirmé par le comptable"
}

/** Tax regime of an order: exemption with its justification, or a rate confirmed by the accountant. A rate is never typed. */
export function TaxFields({ value, onChange, params, wide }: { value: TaxValue; onChange: (v: Partial<TaxValue>) => void; params: TaxParam[]; wide?: string }) {
  const list = params.filter(p => p.nature === value.tax_regime), taxed = value.tax_regime === "recuperable" || value.tax_regime === "non_recuperable"
  const label = "block text-xs font-medium text-gray-600"
  return (
    <>
      <label className="block space-y-1"><span className={label}>Régime fiscal *</span>
        <select aria-label="Régime fiscal" className={field} value={value.tax_regime} onChange={e => onChange({ tax_regime: e.target.value as TaxRegime, tax_param_id: "" })}>
          <option value="a_preciser">Choisir…</option><option value="sans_taxe">Sans taxe (exonéré / hors champ)</option><option value="recuperable">TVA récupérable</option><option value="non_recuperable">TVA non récupérable</option>
        </select></label>
      {value.tax_regime === "sans_taxe" && <label className={`block space-y-1 ${wide ?? ""}`}><span className={label}>Justification de l&apos;exonération *</span>
        <input aria-label="Justification de l'exonération" className={field} maxLength={500} placeholder="Texte, attestation ou motif, avec sa référence" value={value.tax_justification} onChange={e => onChange({ tax_justification: e.target.value })} /></label>}
      {taxed && list.length > 0 && <label className={`block space-y-1 ${wide ?? ""}`}><span className={label}>Taux confirmé par le comptable *</span>
        <select aria-label="Taux confirmé par le comptable" className={field} value={value.tax_param_id} onChange={e => onChange({ tax_param_id: e.target.value })}><option value="">Choisir…</option>
          {list.map(p => <option key={p.id} value={p.id}>{p.label} ({p.rate.toLocaleString("fr")} %){p.nature === "non_recuperable" ? p.in_stock_cost ? ", ajoutée au coût du stock" : ", hors coût du stock" : ""}</option>)}</select></label>}
      {taxed && !list.length && <p className={`self-end p-2.5 rounded-lg bg-amber-50 text-amber-800 text-xs ${wide ?? ""}`}>Aucun taux confirmé par le comptable pour ce régime. Le brouillon s&apos;enregistre, mais la commande ne pourra être validée qu&apos;après son enregistrement dans Paramètres, « Fiscalité des achats ».</p>}
    </>
  )
}
