"use client"

import { InfoTip } from "@/components/ui/InfoTip"
import { offStockLabel } from "@/lib/product-labels"
import { useMemo, useState } from "react"
import { useRouter } from "next/navigation"
import { AlertTriangle, Plus, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/Button"
import { Modal } from "@/components/ui/Modal"
import { usePerms } from "@/components/PermissionsProvider"
import { formatCurrency } from "@/lib/utils"
import { COST_TYPES, EXCLUDED_COSTS, INCOTERMS, costLabel, doubleEntryWarnings, incotermWarnings, purchaseAmounts, type PurchaseTerms, type TaxParam, OFF_STOCK_LABEL } from "@/lib/purchase"
import { ProductSelect, type PickProduct } from "./ProductSelect"
import { TaxFields, taxMissing, type TaxValue } from "./TaxFields"

export interface FormSupplier { id: string; name: string; currency: string; payment_terms: string | null }
type Treatment = "" | "supplier" | "third" | "included"
interface LineRow { key: number; product_id: string | null; description: string; quantity: string; price: string }
interface CostRow { key: number; type: string; label: string; amount: string; currency: string; treatment: Treatment }
export interface FormInitial {
  id: string; number: string
  supplier_id: string | null; supplier_name: string; currency: string; order_date: string; expected_date: string; incoterm: string
  discount: string; notes: string; terms_conditions: string; project_code: string
  lines: Omit<LineRow, "key">[]; costs: Omit<CostRow, "key">[]; terms: PurchaseTerms
}
const PROJECTS: Record<string, { value: string; label: string }[]> = {
  geg_guinee: [{ value: "GEG-GUI", label: "GEG Guinée" }, { value: "VALOIL", label: "ValOil" }, { value: "AUTRE", label: "Autre" }],
  geg_singapore: [{ value: "GEG-SING", label: "GEG Singapour" }, { value: "VALOIL", label: "ValOil" }, { value: "AUTRE", label: "Autre" }],
}
const field = "w-full px-3 py-2 text-sm border border-gray-200 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
let uid = 0
const newLine = (): LineRow => ({ key: ++uid, product_id: null, description: "", quantity: "", price: "" })
const num = (s: string) => Number(String(s).replace(",", "."))

/** Entry of a purchase order, new or still in draft. Saving never commits to anything; validating is a separate button. */
export function PurchaseForm({ locale, schema, today, products, suppliers: initialSuppliers, taxParams, initial }: {
  locale: string; schema: string; today: string; products: PickProduct[]; suppliers: FormSupplier[]; taxParams: TaxParam[]; initial?: FormInitial
}) {
  const router = useRouter()
  const { can } = usePerms()
  const [suppliers, setSuppliers] = useState(initialSuppliers)
  const [f, setF] = useState({
    supplier_id: initial?.supplier_id ?? "", currency: initial?.currency ?? "GNF", order_date: initial?.order_date ?? today, expected_date: initial?.expected_date ?? "",
    incoterm: initial?.incoterm ?? "", discount: initial?.discount ?? "", notes: initial?.notes ?? "", terms_conditions: initial?.terms_conditions ?? "", project_code: initial?.project_code ?? "",
    supplier_reference: initial?.terms.supplier_reference ?? "", payment_due: initial?.terms.payment_due ?? "", tax_regime: initial?.terms.tax_regime ?? "a_preciser", tax_param_id: initial?.terms.tax_param_id ?? "", tax_justification: initial?.terms.tax_justification ?? "", internal: "",
  })
  const [lines, setLines] = useState<LineRow[]>(() => initial?.lines.map(l => ({ ...l, key: ++uid })) ?? [newLine()])
  const [costs, setCosts] = useState<CostRow[]>(() => initial?.costs.map(c => ({ ...c, key: ++uid })) ?? [])
  const [saving, setSaving] = useState<"" | "draft" | "validate">("")
  const [error, setError] = useState<string | null>(null)
  const [confirm, setConfirm] = useState(false)
  const [quick, setQuick] = useState<{ name: string; currency: string; payment_terms: string } | null>(null)
  const [quickError, setQuickError] = useState<string | null>(null)

  const set = (k: keyof typeof f, v: string) => setF(x => ({ ...x, [k]: v }))
  const setLine = (key: number, p: Partial<LineRow>) => setLines(ls => ls.map(l => (l.key === key ? { ...l, ...p } : l)))
  const setCost = (key: number, p: Partial<CostRow>) => setCosts(cs => cs.map(c => (c.key === key ? { ...c, ...p } : c)))
  const supplier = suppliers.find(s => s.id === f.supplier_id)
  const supplierName = supplier?.name ?? (f.supplier_id === (initial?.supplier_id ?? "") ? initial?.supplier_name ?? "" : "")
  const money = (v: number) => formatCurrency(v, f.currency)

  const taxParam = taxParams.find(p => p.id === f.tax_param_id && p.nature === f.tax_regime)
  const terms: PurchaseTerms = useMemo(() => ({
    supplier_reference: f.supplier_reference || null, payment_due: f.payment_due || null, tax_regime: f.tax_regime as PurchaseTerms["tax_regime"],
    tax_param_id: taxParam?.id ?? null, tax_rate: taxParam?.rate ?? null, tax_in_cost: taxParam?.in_stock_cost ?? false, tax_justification: f.tax_justification || null,
    included_costs: costs.filter(c => c.treatment === "included").map(c => ({ type: c.type, label: c.label || costLabel(c.type), amount: c.amount === "" ? null : num(c.amount) })),
    supplier_cost_ids: costs.filter(c => c.treatment === "supplier").map(c => String(c.key)),
  }), [f, costs, taxParam])
  const typeOf = (l: LineRow) => products.find(p => p.id === l.product_id)?.type
  const isService = (l: LineRow) => products.find(p => p.id === l.product_id)?.service === true
  const added = costs.filter(c => c.treatment === "supplier" || c.treatment === "third")
  const a = purchaseAmounts({ discountPct: num(f.discount) || 0, currency: f.currency },
    lines.map(l => ({ quantity: num(l.quantity) || 0, price: num(l.price) || 0, stock: !!l.product_id && !isService(l) })),
    added.map(c => ({ id: String(c.key), type: c.type, amount: num(c.amount) || 0, currency: c.currency })), terms)
  const warnings = [...incotermWarnings(f.incoterm, added.map(c => c.type)), ...doubleEntryWarnings(lines.filter(l => typeOf(l) === "service").map(l => ({ label: l.description, amount: (num(l.quantity) || 0) * (num(l.price) || 0) })), added.filter(c => c.currency === f.currency).map(c => ({ label: c.label || costLabel(c.type), amount: num(c.amount) || 0 })))]

  function check(): string | null {
    if (!supplierName) return "Choisissez le fournisseur"
    if (!f.order_date) return "La date de commande est obligatoire"
    if (!f.incoterm) return "Choisissez l'incoterm : il indique quels frais sont déjà compris dans le prix du fournisseur (achat local au dépôt du fournisseur : EXW)"
    if (f.expected_date && f.expected_date < f.order_date) return "L'arrivée prévue ne peut pas précéder la date de commande"
    const used = lines.filter(l => l.product_id || l.description || l.quantity || l.price)
    if (!used.length) return "Ajoutez au moins un produit"
    for (const l of used) {
      if (!l.description) return "Choisissez le produit de chaque ligne"
      if (!(num(l.quantity) > 0)) return `« ${l.description} » : la quantité doit être supérieure à zéro`
      if (l.price === "" || !(num(l.price) >= 0)) return `« ${l.description} » : saisissez le prix unitaire`
    }
    for (const c of costs) {
      const n = c.label || costLabel(c.type)
      if (!c.treatment) return `Frais « ${n} » : indiquez s'il est déjà compris dans le prix, facturé par le fournisseur ou par un tiers`
      if (c.treatment !== "included" && !(num(c.amount) > 0)) return `Frais « ${n} » : saisissez un montant supérieur à zéro`
    }
    return null
  }

  async function save(validate: boolean) {
    const bad = check() ?? (validate ? taxMissing(f as TaxValue, taxParams) : null)
    setConfirm(false)
    if (bad) { setError(bad); window.scrollTo?.({ top: 0 }); return }
    setSaving(validate ? "validate" : "draft"); setError(null)
    try {
      const body = {
        order: { supplier_id: f.supplier_id || null, supplier_name: supplierName, currency: f.currency, order_date: f.order_date, expected_date: f.expected_date || null, incoterm: f.incoterm || null,
          global_discount_pct: num(f.discount) || 0, notes: f.notes, terms_conditions: f.terms_conditions, project_code: f.project_code || null },
        lines: lines.filter(l => l.description).map(l => ({ product_id: l.product_id, description: l.description, quantity: num(l.quantity), fob_unit_price: num(l.price) })),
        costs: added.map(c => ({ type: c.type, label: c.label || costLabel(c.type), amount: num(c.amount), currency: c.currency, billed_by_supplier: c.treatment === "supplier" })),
        terms, internal_note: f.internal,
      }
      const res = await fetch(initial ? `/api/achats/${initial.id}` : "/api/achats", { method: initial ? "PATCH" : "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json.error ?? `Erreur ${res.status}`)
      if (initial && f.internal.trim()) await fetch(`/api/achats/${initial.id}/notes`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: f.internal }) })
      let message = json.warning as string | undefined
      if (validate && !message) {
        const v = await fetch(`/api/achats/${json.id}/status`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "valider" }) })
        if (!v.ok) message = `Brouillon enregistré, mais non validé : ${(await v.json().catch(() => ({}))).error ?? `erreur ${v.status}`}`
      }
      router.push(`/${locale}/achats/${json.id}${message ? `?message=${encodeURIComponent(message)}` : ""}`)
      router.refresh()
    } catch (e) {
      setError(e instanceof Error ? e.message : "Enregistrement impossible"); setSaving("")
      window.scrollTo?.({ top: 0 })
    }
  }

  async function createSupplier() {
    if (!quick?.name.trim()) { setQuickError("Le nom est obligatoire"); return }
    setQuickError(null)
    const res = await fetch("/api/suppliers", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: quick.name.trim(), currency: quick.currency, payment_terms: quick.payment_terms || null }) })
    const json = await res.json().catch(() => ({}))
    if (!res.ok || !json.id) { setQuickError(json.error ?? "Le fournisseur n'a pas été créé"); return }
    setSuppliers(s => [...s, { id: json.id, name: quick.name.trim(), currency: quick.currency, payment_terms: quick.payment_terms || null }].sort((x, y) => x.name.localeCompare(y.name)))
    setF(x => ({ ...x, supplier_id: json.id, currency: quick.currency })); setQuick(null)
  }

  const buttons = (
    <div className="flex flex-wrap gap-2">
      <Button type="button" variant="secondary" onClick={() => router.push(initial ? `/${locale}/achats/${initial.id}` : `/${locale}/achats`)}>Annuler la saisie</Button>
      <Button type="button" variant={can("achats.modifier") ? "secondary" : "primary"} disabled={!!saving} onClick={() => save(false)}>{saving === "draft" ? "Enregistrement…" : "Enregistrer le brouillon"}</Button>
      {can("achats.modifier") && <Button type="button" disabled={!!saving} onClick={() => { const b = check() ?? taxMissing(f as TaxValue, taxParams); if (b) { setError(b); window.scrollTo?.({ top: 0 }); return } setError(null); setConfirm(true) }}>{saving === "validate" ? "Validation…" : "Valider la commande"}</Button>}
    </div>
  )

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-1"><h1 className="text-2xl font-bold text-gray-900">{initial ? `Modifier le brouillon ${initial.number}` : "Nouvelle commande fournisseur"}</h1><InfoTip text="Un brouillon n'a aucun effet sur le stock ni sur les prévisions, et rien n'est envoyé au fournisseur." /></div>
        </div>
        {buttons}
      </div>
      {error && <p role="alert" className="flex gap-2 p-3 rounded-lg bg-red-50 text-red-700 text-sm"><AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />{error}</p>}

      <div className="grid xl:grid-cols-2 gap-4 items-start">
        <Card title="Fournisseur et conditions">
          <div className="grid sm:grid-cols-3 gap-3">
            <L label="Fournisseur *" className="sm:col-span-2">
              <div className="flex gap-2">
                <select aria-label="Fournisseur" className={field} value={f.supplier_id} onChange={e => { const s = suppliers.find(x => x.id === e.target.value); setF(x => ({ ...x, supplier_id: e.target.value, currency: s?.currency && lines.every(l => !l.price) ? s.currency : x.currency })) }}>
                  <option value="">{initial && !initial.supplier_id && initial.supplier_name ? initial.supplier_name : "Choisir…"}</option>
                  {suppliers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
                {can("fournisseurs.gerer") && <Button type="button" variant="secondary" size="sm" className="whitespace-nowrap" onClick={() => { setQuickError(null); setQuick({ name: "", currency: f.currency, payment_terms: "" }) }}><Plus className="w-3.5 h-3.5" /> Nouveau</Button>}
              </div>
              {supplier?.payment_terms && <span className="text-xs text-gray-500">Conditions habituelles : {supplier.payment_terms}</span>}
            </L>
            <L label="Référence fournisseur"><input className={field} value={f.supplier_reference} placeholder="N° de son devis ou offre" onChange={e => set("supplier_reference", e.target.value)} /></L>
            <L label="Date de commande *"><input type="date" required className={field} value={f.order_date} onChange={e => set("order_date", e.target.value)} /></L>
            <L label="Arrivée prévue"><input type="date" className={field} min={f.order_date} value={f.expected_date} onChange={e => set("expected_date", e.target.value)} /></L>
            <L label="Échéance de paiement"><input type="date" className={field} value={f.payment_due} onChange={e => set("payment_due", e.target.value)} /></L>
            <L label="Devise *"><select className={field} value={f.currency} onChange={e => { const v = e.target.value; setCosts(cs => cs.map(c => (c.currency === f.currency ? { ...c, currency: v } : c))); set("currency", v) }}>{["GNF", "USD", "EUR", "XOF"].map(c => <option key={c}>{c}</option>)}</select></L>
            <L label="Incoterm *"><select required className={field} value={f.incoterm} onChange={e => set("incoterm", e.target.value)}><option value="">Choisir…</option>{INCOTERMS.map(i => <option key={i.value} value={i.value}>{i.label}</option>)}</select></L>
            <L label="Remise globale (%)"><input type="number" min="0" max="100" step="any" className={field} value={f.discount} onChange={e => set("discount", e.target.value)} /></L>
            <TaxFields value={f as TaxValue} onChange={v => { setError(null); setF(x => ({ ...x, ...v })) }} params={taxParams} wide="sm:col-span-2" />
            <L label="Projet analytique (facultatif)"><select className={field} value={f.project_code} onChange={e => set("project_code", e.target.value)}><option value="">Aucun</option>{(PROJECTS[schema] ?? []).map(p => <option key={p.value} value={p.value}>{p.label}</option>)}</select></L>
          </div>
        </Card>

        <Card title="Montants">
          <Row label="Marchandises HT" value={money(a.goods)} />
          {a.services > 0 && <Row label={OFF_STOCK_LABEL} value={money(a.services)} />}
          {a.discount > 0 && <Row label={`Remise (${f.discount} %)`} value={`- ${money(a.discount)}`} />}
          {a.bySupplier > 0 && <Row label="Frais facturés par le fournisseur" value={money(a.bySupplier)} />}
          <Row label={a.rate ? `Taxe (${a.rate} %)` : "Taxe"} value={a.tax == null ? "À préciser" : money(a.tax)} />
          <Row label="Total fournisseur TTC" value={a.ttc == null ? "Régime fiscal à compléter" : money(a.ttc)} strong />
          <Row label="Frais facturés par des tiers" value={money(a.byThird)} />
          {a.costTax > 0 && <Row label="Dont TVA non récupérable, ajoutée au coût" value={money(a.costTax)} />}
          <Row label="Coût d'entrée en stock prévu" value={money(a.stockCost)} strong />
          <p className="text-xs text-gray-500 pt-2">Le coût d&apos;entrée en stock retient les marchandises et les frais ajoutés, hors assurance et avance de TVA.{a.otherCurrency > 0 && ` ${a.otherCurrency} frais dans une autre devise : converti(s) au taux du jour de la réception, non additionné(s) ici.`}</p>
        </Card>
      </div>

      <Card title="Produits commandés">
        <div className="overflow-x-auto"><table className="w-full text-sm min-w-[760px]">
          <thead><tr className="text-xs text-gray-500 text-left"><th className="pb-2 font-medium">Produit *</th><th className="pb-2 pl-2 font-medium w-28">Conditionnement</th><th className="pb-2 pl-2 font-medium w-28">Quantité *</th><th className="pb-2 pl-2 font-medium w-40">Prix unitaire HT *</th><th className="pb-2 pl-2 font-medium w-40 text-right">Montant HT</th><th className="w-10" /></tr></thead>
          <tbody>{lines.map((l, i) => (
            <tr key={l.key}>
              <td className="py-1"><ProductSelect label={`Produit ligne ${i + 1}`} products={products} value={l.product_id} onPick={p => setLine(l.key, { product_id: p.id, description: p.name })} />
                {!l.product_id && l.description && <span className="text-xs text-amber-700">Ligne libre « {l.description} » : choisissez sa fiche du catalogue</span>}</td>
              <td className="py-1 pl-2 text-gray-600">{isService(l) ? <span className="text-xs">{offStockLabel(l.product_id, typeOf(l))}, sans stock</span> : products.find(p => p.id === l.product_id)?.packaging ?? "-"}</td>
              <td className="py-1 pl-2"><input aria-label={`Quantité ligne ${i + 1}`} type="number" min="0" step="any" className={field + " text-right"} value={l.quantity} onChange={e => setLine(l.key, { quantity: e.target.value })} /></td>
              <td className="py-1 pl-2"><input aria-label={`Prix ligne ${i + 1}`} type="number" min="0" step="any" className={field + " text-right"} value={l.price} onChange={e => setLine(l.key, { price: e.target.value })} /></td>
              <td className="py-1 pl-2 text-right tabular-nums">{money((num(l.quantity) || 0) * (num(l.price) || 0))}</td>
              <td className="py-1 pl-2"><button type="button" title="Retirer cette ligne" aria-label={`Retirer la ligne ${i + 1}`} disabled={lines.length === 1} onClick={() => setLines(ls => ls.filter(x => x.key !== l.key))} className="p-1.5 text-gray-400 hover:text-red-600 disabled:opacity-30"><Trash2 className="w-4 h-4" /></button></td>
            </tr>))}</tbody>
        </table></div>
        {lines.some(l => typeOf(l) === "consumable") && <p className="mt-2 text-xs text-gray-600">Un consommable n&apos;entre ni en stock, ni dans le coût des marchandises.</p>}
        {lines.some(l => typeOf(l) === "service") && <p className="mt-2 text-xs text-gray-600">Une prestation n&apos;entre ni en stock, ni dans le coût des marchandises. Un transport, une douane ou une manutention lié à ces marchandises se saisit dans « Frais annexes ».</p>}
        <Button type="button" variant="secondary" size="sm" className="mt-3" onClick={() => setLines(ls => [...ls, newLine()])}><Plus className="w-3.5 h-3.5" /> Ajouter un produit</Button>
      </Card>

      <Card title={<>Frais annexes<InfoTip text="Un frais déjà compris dans le prix est noté pour information, sans être ajouté au coût. L'assurance et l'avance de TVA n'entrent pas dans le coût du stock." /></>}>
        {costs.length > 0 && <div className="overflow-x-auto"><table className="w-full text-sm min-w-[860px]">
          <thead><tr className="text-xs text-gray-500 text-left"><th className="pb-2 font-medium w-52">Nature</th><th className="pb-2 pl-2 font-medium">Libellé</th><th className="pb-2 pl-2 font-medium w-36">Montant</th><th className="pb-2 pl-2 font-medium w-24">Devise</th><th className="pb-2 pl-2 font-medium w-64">Déjà compris dans le prix ? *</th><th className="pb-2 pl-2 font-medium w-28">Coût du stock</th><th className="w-10" /></tr></thead>
          <tbody>{costs.map((c, i) => (
            <tr key={c.key}>
              <td className="py-1"><select aria-label={`Nature du frais ${i + 1}`} className={field} value={c.type} onChange={e => setCost(c.key, { type: e.target.value })}>{COST_TYPES.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}</select></td>
              <td className="py-1 pl-2"><input aria-label={`Libellé du frais ${i + 1}`} className={field} placeholder={costLabel(c.type)} value={c.label} onChange={e => setCost(c.key, { label: e.target.value })} /></td>
              <td className="py-1 pl-2"><input aria-label={`Montant du frais ${i + 1}`} type="number" min="0" step="any" className={field + " text-right"} value={c.amount} onChange={e => setCost(c.key, { amount: e.target.value })} /></td>
              <td className="py-1 pl-2"><select aria-label={`Devise du frais ${i + 1}`} className={field} value={c.currency} onChange={e => setCost(c.key, { currency: e.target.value })}>{["GNF", "USD", "EUR", "XOF"].map(x => <option key={x}>{x}</option>)}</select></td>
              <td className="py-1 pl-2"><select aria-label={`Traitement du frais ${i + 1}`} className={field} value={c.treatment} onChange={e => setCost(c.key, { treatment: e.target.value as Treatment })}>
                <option value="">À choisir…</option><option value="included">Oui, déjà compris</option><option value="supplier">Non, facturé par le fournisseur</option><option value="third">Non, facturé par un tiers</option></select></td>
              <td className="py-1 pl-2 text-xs text-gray-600">{!c.treatment ? "-" : c.treatment === "included" ? "Déjà dans le prix" : EXCLUDED_COSTS.includes(c.type) ? "Exclu" : "Imputé"}</td>
              <td className="py-1 pl-2"><button type="button" title="Retirer ce frais" aria-label={`Retirer le frais ${i + 1}`} onClick={() => setCosts(cs => cs.filter(x => x.key !== c.key))} className="p-1.5 text-gray-400 hover:text-red-600"><Trash2 className="w-4 h-4" /></button></td>
            </tr>))}</tbody>
        </table></div>}
        {warnings.map(w => <p key={w} className="flex gap-2 mt-3 p-3 rounded-lg bg-amber-50 text-amber-800 text-sm"><AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />{w}</p>)}
        <Button type="button" variant="secondary" size="sm" className="mt-3" onClick={() => setCosts(cs => [...cs, { key: ++uid, type: "transport_maritime", label: "", amount: "", currency: f.currency, treatment: "" }])}><Plus className="w-3.5 h-3.5" /> Ajouter un frais</Button>
      </Card>

      <Card title="Notes et conditions">
        <div className="grid md:grid-cols-2 gap-3">
          <L label="Notes destinées au fournisseur (imprimées)"><textarea rows={3} className={field} value={f.notes} onChange={e => set("notes", e.target.value)} /></L>
          <L label={initial ? "Ajouter une note interne (jamais imprimée)" : "Notes internes (jamais imprimées)"}><textarea rows={3} className={field + " bg-amber-50/40"} value={f.internal} onChange={e => set("internal", e.target.value)} /></L>
          <L label="Conditions commerciales (imprimées sur le bon de commande)" className="md:col-span-2"><textarea rows={3} className={field} value={f.terms_conditions} onChange={e => set("terms_conditions", e.target.value)} /></L>
        </div>
      </Card>
      <div className="flex justify-end">{buttons}</div>

      <Modal open={confirm} onClose={() => setConfirm(false)} title="Valider la commande ?">
        <div className="space-y-4 text-sm text-gray-600">
          <p><strong className="text-gray-900">{supplierName}</strong> · {lines.filter(l => l.description).length} produit(s) · {money(a.ht)} HT</p>
          <p>Les quantités deviennent des achats à recevoir et le contenu de la commande n&apos;est plus modifiable. Rien n&apos;est envoyé au fournisseur : transmettez-lui le bon de commande PDF.</p>
          <div className="flex justify-end gap-2"><Button variant="secondary" onClick={() => setConfirm(false)}>Continuer la saisie</Button><Button onClick={() => save(true)}>Valider la commande</Button></div>
        </div>
      </Modal>
      <Modal open={!!quick} onClose={() => setQuick(null)} title="Nouveau fournisseur">
        {quick && <div className="space-y-3">
          <L label="Nom *"><input autoFocus className={field} value={quick.name} onChange={e => setQuick({ ...quick, name: e.target.value })} /></L>
          <div className="grid grid-cols-2 gap-3"><L label="Devise"><select className={field} value={quick.currency} onChange={e => setQuick({ ...quick, currency: e.target.value })}>{["GNF", "USD", "EUR", "XOF"].map(c => <option key={c}>{c}</option>)}</select></L>
            <L label="Conditions de paiement"><input className={field} value={quick.payment_terms} onChange={e => setQuick({ ...quick, payment_terms: e.target.value })} /></L></div>
          {quickError && <p role="alert" className="text-sm text-red-600">{quickError}</p>}
          <div className="flex justify-end gap-2"><Button variant="secondary" onClick={() => setQuick(null)}>Fermer</Button><Button onClick={createSupplier}>Créer le fournisseur</Button></div>
        </div>}
      </Modal>
    </div>
  )
}

export function Card({ title, children, action }: { title: React.ReactNode; children: React.ReactNode; action?: React.ReactNode }) {
  return <section className="bg-white rounded-xl border border-gray-200 shadow-sm p-5"><div className="flex items-center justify-between gap-3 mb-3"><h2 className="font-semibold text-gray-900">{title}</h2>{action}</div>{children}</section>
}
export function L({ label, children, className }: { label: string; children: React.ReactNode; className?: string }) {
  return <label className={`block space-y-1 ${className ?? ""}`}><span className="block text-xs font-medium text-gray-600">{label}</span>{children}</label>
}
export function Row({ label, value, strong }: { label: string; value: React.ReactNode; strong?: boolean }) {
  return <div className="flex justify-between gap-4 py-2 border-b border-gray-100 last:border-0 text-sm"><span className="text-gray-500">{label}</span><span className={`text-right tabular-nums ${strong ? "font-bold text-gray-900" : "font-medium text-gray-800"}`}>{value}</span></div>
}
