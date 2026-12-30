"use client"

import { useRef, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { AlertTriangle, ArrowLeft, CheckCircle2, ChevronDown, FileText, Lock, Paperclip, Plus, Trash2, Upload } from "lucide-react"
import { Button } from "@/components/ui/Button"
import { Modal } from "@/components/ui/Modal"
import { dateFr } from "@/components/ui/DataTable"
import { usePerms } from "@/components/PermissionsProvider"
import { StageBar } from "@/components/purchase/StageBar"
import { ReceptionModal } from "@/components/purchase/ReceptionModal"
import { CostLines, FinalCostsModal, type CostLine, type PhysicalStock } from "@/components/purchase/FinalCosts"
import { TaxFields, taxMissing, type TaxValue } from "@/components/purchase/TaxFields"
import { receivedIn, unitMismatch } from "@/lib/product-labels"
import { Card, L, Row } from "@/components/purchase/PurchaseForm"
import { formatCurrency } from "@/lib/utils"
import { COST_TYPES, EXCLUDED_COSTS, STAGE_LABEL, TAX_REGIMES, costLabel, doubleEntryWarnings, incotermWarnings, purchaseStage, type PurchaseStage, type PurchaseTerms, type TaxParam, type purchaseAmounts } from "@/lib/purchase"

export interface OrderLine { id: string; productId: string | null; code: string | null; reference: string | null; name: string; description: string; packaging: string | null; unit: string | null; service: boolean; ordered: number; received: number; price: number | null; feePerUnit: number | null; costPerUnit: number | null }
export interface OrderView {
  id: string; number: string; stage: PurchaseStage; supplier: string; currency: string; companyCurrency: string
  orderDate: string | null; expectedDate: string | null; paymentDue: string | null; supplierReference: string | null; incoterm: string | null; project: string | null
  notes: string | null; conditions: string | null; discount: number; costsFinal: boolean; prices: boolean; seeInvoices: boolean
  terms: PurchaseTerms | null; amounts: ReturnType<typeof purchaseAmounts> | null; history: string[]
  lines: OrderLine[]
  costs: { id: string; type: string; label: string; amount: number; currency: string; bySupplier: boolean; excluded: boolean; provisional: number | null; invoiceRef: string | null }[]
  /** tax regime recorded on the order (false: order validated before the rule of 29/12/2026) */
  taxSet: boolean; taxParams: TaxParam[]
  closure: { at: string; by: string; note: string; goodsOrdered: number; goodsFinal: number; goodsRef: string | null; gapHeld: number; gapOut: number; toConfirm: boolean; lines: CostLine[]; physical: PhysicalStock[] | null } | null
  receptions: { id: string; number: string; date: string; recordedAt: string; by: string; supplierBl: string | null; supplierBlDate: string | null; reserves: string | null; supplierFile: string | null; documentId: string | null; signed: boolean; proofName: string | null; provisional: boolean; lines: { productId: string | null; code: string | null; description: string; quantity: number; warehouse: string; cost: number | null; costInitial: number | null }[] }[]
  invoices: { id: string; number: string; reference: string | null; date: string | null; dueDate: string | null; ht: number; tax: number; ttc: number; currency: string; cancelled: boolean; paid: number; reception: string | null }[]
  files: { name: string; href: string; info: string }[]
  internalNotes: { id: string; text: string; by: string; at: string }[]
  activity: { id: string; type: string; payload: Record<string, unknown>; by: string; at: string }[]
  shipment: string | null
  warehouses: { id: string; name: string }[]; directId: string | null; directTargets: { id: string; productId: string; label: string; remaining: number }[]
}
type Tab = "produits" | "frais" | "receptions"
type Act = "valider" | "brouillon" | "annuler" | "expedition"
const field = "w-full px-3 py-2 text-sm border border-gray-200 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
const link = "text-blue-700 hover:underline"
const q = (n: number) => n.toLocaleString("fr", { maximumFractionDigits: 3 })

export default function AchatDetailClient({ locale, o, today, message, initialTab }: { locale: string; o: OrderView; today: string; message: string | null; initialTab: Tab }) {
  const router = useRouter()
  const { can } = usePerms()
  const [tab, setTab] = useState<Tab>(initialTab)
  const [menu, setMenu] = useState(false)
  const [act, setAct] = useState<Act | null>(null)
  const [receiving, setReceiving] = useState(false)
  const [flash, setFlash] = useState<{ ok: boolean; text: string } | null>(message ? { ok: false, text: message } : null)
  const [completing, setCompleting] = useState(false), [finalising, setFinalising] = useState(false)
  const [showActivity, setShowActivity] = useState(false)
  const [busy, setBusy] = useState(false)

  const money = (v: number | null | undefined) => (v == null ? "—" : formatCurrency(v, o.currency))
  const local = (v: number | null | undefined) => (v == null ? "—" : formatCurrency(v, o.companyCurrency))
  const draft = o.stage === "draft", open = o.stage === "ordered" || o.stage === "partial"
  const remaining = o.lines.reduce((s, l) => s + Math.max(0, l.ordered - l.received), 0)
  const canReceive = can("achats.receptionner")

  async function duplicate() {
    setMenu(false); setBusy(true)
    const res = await fetch(`/api/achats/${o.id}/duplicate`, { method: "POST" })
    const json = await res.json().catch(() => ({}))
    setBusy(false)
    if (!res.ok) { setFlash({ ok: false, text: json.error ?? "Duplication impossible" }); return }
    router.push(`/${locale}/achats/${json.id}`)
  }
  // an order validated before the rule: its regime is completed once, before the costs become final
  const taxTodo = !!o.terms && !o.taxSet && !draft && o.stage !== "cancelled" && !o.costsFinal && can("achats.modifier")
  const canFinalise = o.prices && can("stock.valeur_corriger") && !o.costsFinal && o.stage !== "cancelled" && o.receptions.length > 0 && o.lines.some(l => !l.service && l.received > 0) && (o.taxSet || can("achats.modifier"))
  const started = o.stage === "partial" || o.stage === "received"
  const items: { label: string; run: () => void; show: boolean; off?: string }[] = [
    { label: "Revenir au brouillon", run: () => setAct("brouillon"), show: !draft && o.stage !== "cancelled" && can("achats.modifier"), off: started ? "Marchandise déjà reçue" : undefined },
    { label: "Dupliquer", run: duplicate, show: can("achats.creer") },
    { label: "Signaler l'expédition", run: () => setAct("expedition"), show: open && can("achats.modifier") },
    { label: "Annuler", run: () => setAct("annuler"), show: o.stage !== "cancelled" && can("achats.annuler"), off: started ? "Marchandise déjà reçue : passez par un retour fournisseur" : undefined },
  ].filter(i => i.show)

  return (
    <div className="space-y-4">
      <Link href={`/${locale}/achats`} className="inline-flex items-center gap-1 text-sm text-gray-500 hover:text-gray-800"><ArrowLeft className="w-4 h-4" /> Commandes fournisseurs</Link>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Bon de commande {o.number}</h1>
          <p className="text-sm text-gray-500 mt-0.5">{[o.supplier, o.prices ? o.currency : null, dateFr(o.orderDate)].filter(Boolean).join(" · ")}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {o.prices && <a href={`/api/achats/${o.id}/pdf`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg bg-white border border-gray-200 text-gray-700 shadow-sm hover:bg-gray-50"><FileText className="w-4 h-4" /> Bon de commande PDF</a>}
          {items.length > 0 && <div className="relative">
            <Button variant="secondary" disabled={busy} aria-expanded={menu} onClick={() => setMenu(!menu)}>Actions <ChevronDown className="w-4 h-4" /></Button>
            {menu && <><div className="fixed inset-0 z-20" onClick={() => setMenu(false)} />
              <div role="menu" className="absolute right-0 z-30 mt-1 w-64 py-1 bg-white border border-gray-200 rounded-lg shadow-lg">{items.map(i => <button key={i.label} role="menuitem" disabled={!!i.off} onClick={() => { setMenu(false); i.run() }} className="block w-full px-4 py-2 text-left text-sm text-gray-700 hover:bg-gray-50 disabled:text-gray-400 disabled:hover:bg-white">{i.label}{i.off && <span className="block text-xs">{i.off}</span>}</button>)}</div></>}
          </div>}
          {draft && can("achats.modifier") && <Link href={`/${locale}/achats/${o.id}/modifier`} className="inline-flex items-center px-4 py-2 text-sm font-medium rounded-lg bg-white border border-gray-200 text-gray-700 shadow-sm hover:bg-gray-50">Modifier</Link>}
          {draft && can("achats.modifier") && <Button onClick={() => setAct("valider")}>Valider la commande</Button>}
          {open && remaining > 0 && canReceive && <Button onClick={() => setReceiving(true)}>Réceptionner</Button>}
        </div>
      </div>
      {flash && <p role="status" className={`flex gap-2 p-3 rounded-lg text-sm ${flash.ok ? "bg-emerald-50 text-emerald-800" : "bg-red-50 text-red-700"}`}>{flash.ok ? <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0" /> : <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />}{flash.text}</p>}

      {taxTodo && <p className="flex flex-wrap items-center gap-2 p-3 rounded-lg text-sm bg-amber-50 text-amber-900"><AlertTriangle className="w-4 h-4 shrink-0" />Commande validée avant que le régime fiscal soit obligatoire.<button className={`font-medium ${link}`} onClick={() => setCompleting(true)}>Compléter le régime fiscal</button></p>}

      <section className="bg-white rounded-xl border border-gray-200 shadow-sm p-5 space-y-5">
        <StageBar stage={o.stage} skippedPartial={o.receptions.length <= 1} />
        <dl className="grid grid-cols-2 md:grid-cols-4 gap-x-6 gap-y-3 text-sm">
          {([["Fournisseur", o.supplier], ["Référence fournisseur", o.supplierReference ?? "Non renseignée"], ["Date de commande", o.orderDate ? dateFr(o.orderDate) : "Non renseignée"], ["Arrivée prévue", o.expectedDate ? dateFr(o.expectedDate) : "Non renseignée"],
            ["Échéance de paiement", o.paymentDue ? dateFr(o.paymentDue) : "Non renseignée"], ["Incoterm", o.incoterm ?? "Non renseigné"], ...(o.terms ? [["Régime fiscal", TAX_REGIMES.find(t => t.value === o.terms!.tax_regime)!.label + (o.terms.tax_rate && o.amounts?.rate ? ` (${o.terms.tax_rate} %)` : "") + (o.terms.tax_justification ? ` : ${o.terms.tax_justification}` : "")]] : []),
            ...(o.shipment ? [["Expédition signalée", dateFr(o.shipment)]] : []), ...(o.project ? [["Projet analytique", o.project]] : [])] as [string, string][]).map(([k, v]) => <div key={k}><dt className="text-xs text-gray-500">{k}</dt><dd className="font-medium text-gray-900">{v}</dd></div>)}
        </dl>
      </section>

      <section className="bg-white rounded-xl border border-gray-200 shadow-sm">
        <div role="tablist" className="flex flex-wrap gap-1 px-4 border-b border-gray-200">
          {([["produits", "Produits"], ...(o.prices ? [["frais", "Frais annexes et coût de revient"]] : []), ["receptions", `Réceptions${o.receptions.length ? ` (${o.receptions.length})` : ""}`]] as [Tab, string][]).map(([k, l]) => (
            <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={`px-4 py-3 text-sm font-semibold border-b-2 -mb-px ${tab === k ? "border-blue-600 text-blue-700" : "border-transparent text-gray-600 hover:text-gray-900"}`}>{l}</button>))}
        </div>
        <div className="p-5">
          {tab === "produits" && <Products o={o} locale={locale} money={money} local={local} toFees={() => setTab("frais")} />}
          {tab === "frais" && o.prices && <Fees o={o} money={money} local={local} editable={can("achats.modifier") && !o.costsFinal && o.stage !== "cancelled"} onError={t => setFlash({ ok: false, text: t })} needsTax={taxTodo} onFinalise={canFinalise ? () => (o.taxSet ? setFinalising(true) : setCompleting(true)) : null} />}
          {tab === "receptions" && <Receptions o={o} locale={locale} local={local} remaining={remaining} canReceive={canReceive} onReceive={() => setReceiving(true)} onFlash={setFlash} />}
        </div>
      </section>

      {o.seeInvoices && <Invoices o={o} locale={locale} />}

      <div className="grid lg:grid-cols-2 gap-4 items-start">
        <div className="space-y-4">
          <Card title="Notes fournisseur (imprimées)"><p className="text-sm text-gray-700 whitespace-pre-wrap">{o.notes || <span className="text-gray-400">Aucune note fournisseur renseignée.</span>}</p></Card>
          <Card title="Conditions commerciales (imprimées)"><p className="text-sm text-gray-700 whitespace-pre-wrap">{o.conditions || <span className="text-gray-400">Aucune condition particulière.</span>}</p></Card>
          {o.prices && <Files o={o} onError={t => setFlash({ ok: false, text: t })} />}
        </div>
        <div className="space-y-4">
          <Notes o={o} />
          <Card title="Activité de cette commande" action={<button className={`text-sm ${link}`} onClick={() => setShowActivity(!showActivity)}>{showActivity ? "Masquer" : `Afficher (${o.activity.length})`}</button>}>
            {showActivity && (o.activity.length ? <ul className="space-y-2 text-sm">{o.activity.map(a => <li key={a.id} className="flex justify-between gap-3"><span className="text-gray-800">{activityText(a)}</span><span className="text-xs text-gray-500 whitespace-nowrap">{a.by}, {new Date(a.at).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short", timeZone: "Africa/Conakry" })}</span></li>)}</ul> : <p className="text-sm text-gray-400">Aucune activité enregistrée.</p>)}
          </Card>
          {o.history.length > 0 && <Card title="Données historiques"><ul className="text-sm text-gray-600 space-y-1">{o.history.map(h => <li key={h}>{h}</li>)}</ul></Card>}
        </div>
      </div>

      {act && <ActionModal key={act} act={act} o={o} today={today} onClose={() => setAct(null)} onDone={t => { setAct(null); setFlash({ ok: true, text: t }); router.refresh() }} />}
      {completing && <TaxModal o={o} onClose={() => setCompleting(false)} onDone={() => { setCompleting(false); setFlash({ ok: true, text: "Régime fiscal enregistré." }); router.refresh() }} />}
      {finalising && <FinalCostsModal o={o} onClose={() => setFinalising(false)} onDone={t => { setFinalising(false); setFlash({ ok: true, text: t }) }} />}
      {receiving && <ReceptionModal o={o} today={today} onClose={() => setReceiving(false)} onDone={t => { setReceiving(false); setTab("receptions"); setFlash({ ok: true, text: t }) }} />}
    </div>
  )
}

function activityText(a: OrderView["activity"][number]): string {
  const p = a.payload as Record<string, string & Record<string, string>>
  if (a.type === "status_change") return `${p.from ? STAGE_LABEL[purchaseStage(p.from)] : ""} → ${STAGE_LABEL[purchaseStage(p.to ?? "")]}${p.notes ? ` : ${p.notes}` : ""}`
  if (a.type === "reception") return "Réception enregistrée"
  if (a.type === "shipment") return `Expédition signalée le ${dateFr(p.date)}${p.text ? ` : ${p.text}` : ""}`
  if (a.type === "duplicated") return `Dupliquée depuis ${p.from}`
  if (a.type === "attachment") return `Pièce jointe ajoutée : ${p.name}`
  if (a.type === "costs_final") return `Coûts rendus définitifs${p.notes ? ` : ${p.notes}` : ""}`
  if (a.type === "tax_set") return "Régime fiscal complété"
  if (a.type === "supplier_bl_file") return `BL fournisseur joint : ${p.name}`
  if (a.type === "cost_change") { const c = p.added ?? p.removed; return c ? `Frais ${p.added ? "ajouté" : "retiré"} : ${c.label}, ${Number(c.amount).toLocaleString("fr")} ${c.currency}` : "Frais modifié" }
  return a.type
}

function Products({ o, locale, money, local, toFees }: { o: OrderView; locale: string; money: (v: number | null) => string; local: (v: number | null) => string; toFees: () => void }) {
  const a = o.amounts
  return (
    <div className="space-y-4">
      <div className="overflow-x-auto"><table className="w-full text-sm">
        <thead><tr className="bg-gray-50 text-xs text-gray-600">
          <th className="text-left px-3 py-2">Produit</th><th className="text-left px-3 py-2">Conditionnement</th><th className="text-right px-3 py-2">Commandé</th><th className="text-right px-3 py-2">Reçu</th><th className="text-right px-3 py-2">Reste à recevoir</th>
          {o.prices && <><th className="text-right px-3 py-2">Prix unitaire HT</th><th className="text-right px-3 py-2" title="Part des frais annexes, répartie selon la valeur de chaque produit">Frais imputés / u</th><th className="text-right px-3 py-2">Coût de revient / u</th></>}</tr></thead>
        <tbody className="divide-y divide-gray-100">{o.lines.map(l => (
          <tr key={l.id}>
            <td className="px-3 py-2.5 min-w-[220px]">{l.productId ? <Link className={`font-medium ${link}`} href={`/${locale}/stock/produits/${l.productId}`}>{l.code ?? "Fiche sans code"}</Link> : <span className="text-xs font-medium text-amber-700">Ligne libre, sans fiche</span>}<span className="block text-gray-700">{l.name}</span></td>
            <td className="px-3 py-2.5 text-gray-600">{l.packaging ?? "Non renseigné"}{!l.service && <Counted packaging={l.packaging} unit={l.unit} />}</td>
            <td className="px-3 py-2.5 text-right tabular-nums">{q(l.ordered)}</td>
            <td className="px-3 py-2.5 text-right tabular-nums whitespace-nowrap">{q(l.received)}/{q(l.ordered)}<span className="block text-xs text-gray-400">{receivedIn(l.packaging, !l.service)}</span></td>
            <td className="px-3 py-2.5 text-right tabular-nums font-semibold">{q(Math.max(0, l.ordered - l.received))}</td>
            {o.prices && <><td className="px-3 py-2.5 text-right tabular-nums whitespace-nowrap">{money(l.price)}</td><td className="px-3 py-2.5 text-right tabular-nums whitespace-nowrap">{l.service ? "—" : local(l.feePerUnit)}</td><td className="px-3 py-2.5 text-right tabular-nums whitespace-nowrap font-semibold">{l.service ? "—" : local(l.costPerUnit)}</td></>}
          </tr>))}</tbody>
      </table></div>
      {o.stage === "draft" ? <p className="text-sm text-gray-500">Brouillon : sans effet sur le stock ni sur les prévisions. « Modifier » permet de changer tout son contenu.</p>
        : o.stage !== "cancelled" && <p className="flex gap-2 p-3 rounded-lg bg-blue-50 text-blue-800 text-sm"><Lock className="w-4 h-4 mt-0.5 shrink-0" />Commande validée : fournisseur, devise, produits, quantités, prix et conditions ne sont plus modifiables.</p>}
      {a && <div className="grid md:grid-cols-2 gap-4">
        <div className="border border-gray-200 rounded-lg p-4"><h3 className="font-semibold text-gray-900 mb-1">Montants fournisseur</h3>
          <Row label="Marchandises HT" value={money(a.goods)} />{a.services > 0 && <Row label="Prestations HT, hors stock" value={money(a.services)} />}{a.discount > 0 && <Row label={`Remise (${o.discount} %)`} value={`− ${money(a.discount)}`} />}{a.bySupplier > 0 && <Row label="Frais facturés par le fournisseur" value={money(a.bySupplier)} />}
          <Row label={a.rate ? `Taxe (${a.rate} %)` : "Taxe"} value={a.tax == null ? "À préciser" : money(a.tax)} /><Row strong label="Total fournisseur TTC" value={a.ttc == null ? "Régime fiscal à compléter" : money(a.ttc)} /></div>
        <div className="border border-gray-200 rounded-lg p-4"><h3 className="font-semibold text-gray-900 mb-1">Coût d&apos;entrée en stock</h3>
          <Row label="Marchandises, remise déduite" value={money(a.net)} />
          {o.costs.map(c => <Row key={c.id} label={`${c.label || costLabel(c.type)}${c.excluded ? " (exclu du coût)" : ""}`} value={formatCurrency(c.amount, c.currency)} />)}
          {o.terms?.included_costs.map((c, i) => <Row key={i} label={`${c.label} (déjà compris dans le prix)`} value={c.amount == null ? "—" : money(c.amount)} />)}
          {a.costTax > 0 && <Row label="TVA non récupérable ajoutée au coût" value={money(a.costTax)} />}
          <Row strong label={o.costsFinal ? "Coût de revient définitif" : "Coût de revient prévu"} value={money(a.stockCost)} />
          {a.services > 0 && <p className="text-xs text-gray-500 pt-1">Les prestations ({money(a.services)}) sont dues au fournisseur mais n&apos;entrent ni en stock, ni dans ce coût.</p>}
          <button className={`mt-2 text-sm font-medium ${link}`} onClick={toFees}>Gérer les frais annexes</button></div>
      </div>}
    </div>
  )
}

/** One sheet = one packaging: 10 ordered means 10 of it. An old contradictory unit is shown to be checked, never converted. */
function Counted({ packaging, unit }: { packaging: string | null; unit: string | null }) {
  return <span className="block text-xs text-gray-400">{packaging ? `1 unité = 1 conditionnement « ${packaging} »` : "Conditionnement à compléter sur la fiche"}{unitMismatch(packaging, unit) && <span className="block text-amber-700">Ancienne unité « {unit} » de la fiche à vérifier</span>}</span>
}

function TaxModal({ o, onClose, onDone }: { o: OrderView; onClose: () => void; onDone: () => void }) {
  const [tax, setTax] = useState<TaxValue>({ tax_regime: "a_preciser", tax_param_id: "", tax_justification: "" })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  async function run() {
    const bad = taxMissing(tax, o.taxParams)
    if (bad) return setError(bad)
    setBusy(true); setError(null)
    const res = await fetch(`/api/achats/${o.id}/status`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "regime", tax }) }).catch(() => null)
    const json = await res?.json().catch(() => ({}))
    if (res?.ok) return onDone()
    setBusy(false); setError(json?.error ?? "Enregistrement impossible")
  }
  return (
    <Modal open onClose={onClose} title="Compléter le régime fiscal">
      <div className="space-y-4 text-sm"><p className="text-gray-600">À renseigner une seule fois : le régime n&apos;est plus modifiable ensuite.</p>
        <TaxFields value={tax} onChange={v => setTax(x => ({ ...x, ...v }))} params={o.taxParams} />
        {error && <p role="alert" className="p-3 rounded-lg bg-red-50 text-red-700">{error}</p>}
        <div className="flex justify-end gap-2"><Button variant="secondary" onClick={onClose}>Fermer</Button><Button disabled={busy} onClick={run}>Enregistrer le régime</Button></div></div>
    </Modal>
  )
}

function Fees({ o, money, local, editable, needsTax, onError, onFinalise }: { needsTax: boolean; o: OrderView; money: (v: number | null) => string; local: (v: number | null) => string; editable: boolean; onError: (t: string) => void; onFinalise: (() => void) | null }) {
  const router = useRouter()
  const [form, setForm] = useState<{ type: string; label: string; amount: string; currency: string; by: "" | "supplier" | "third" } | null>(null)
  const [busy, setBusy] = useState(false)
  const a = o.amounts!
  const warnings = [...incotermWarnings(o.incoterm, o.costs.map(c => c.type)), ...doubleEntryWarnings(o.lines.filter(l => l.service).map(l => ({ label: l.name, amount: l.ordered * (l.price ?? 0) })), o.costs.filter(c => c.currency === o.currency).map(c => ({ label: c.label || costLabel(c.type), amount: c.amount })))]
  async function call(url: string, init: RequestInit) {
    setBusy(true)
    const res = await fetch(url, init).catch(() => null)
    const json = await res?.json().catch(() => ({}))
    setBusy(false)
    if (!res?.ok) { onError(json?.error ?? "Enregistrement impossible"); return false }
    router.refresh(); return true
  }
  async function add() {
    if (!form) return
    if (!form.by) { onError("Indiquez qui facture ce frais"); return }
    if (await call(`/api/achats/${o.id}/costs`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ type: form.type, label: form.label, amount: Number(form.amount.replace(",", ".")), currency: form.currency, billed_by_supplier: form.by === "supplier" }) })) setForm(null)
  }
  return (
    <div className="space-y-5">
      {o.closure ? <section className="border border-emerald-200 rounded-lg">
        <header className="px-4 py-3 bg-emerald-50 rounded-t-lg text-sm"><strong className="text-emerald-900">Coûts définitifs</strong><span className="text-emerald-900"> depuis le {new Date(o.closure.at).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short", timeZone: "Africa/Conakry" })}, par {o.closure.by}</span><span className="block text-gray-700">{o.closure.note}</span></header>
        <CostLines lines={o.closure.lines} physical={o.closure.physical} currency={o.companyCurrency} />
        <div className="px-4 py-3 text-sm space-y-1"><p>Marchandises : {money(o.closure.goodsOrdered)} commandés, <strong>{money(o.closure.goodsFinal)}</strong> facturés{o.closure.goodsRef && ` (facture ${o.closure.goodsRef})`}. Stock encore détenu ajusté de <strong>{local(o.closure.gapHeld)}</strong>.</p>
          {o.closure.toConfirm && <p className="text-amber-800">Marchandises déjà sorties : écart de {local(o.closure.gapOut)}, non comptabilisé. Traitement à confirmer avec le comptable.</p>}</div>
      </section> : !o.costsFinal && o.stage !== "cancelled" && <div className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-lg bg-gray-50 text-sm text-gray-700"><span><strong>Coûts provisoires.</strong> Ils deviennent définitifs à réception des factures définitives{o.receptions.length ? "" : ", après la réception de la marchandise"}.{!onFinalise && o.receptions.length > 0 && " Action réservée à un Admin."}{needsTax && o.receptions.length > 0 && <strong className="block text-amber-800">Régime fiscal à compléter avant la finalisation.</strong>}</span>{onFinalise && <Button size="sm" onClick={onFinalise}>{needsTax ? "Compléter le régime fiscal" : "Finaliser les coûts"}</Button>}</div>}
      {warnings.map(w => <p key={w} className="flex gap-2 p-3 rounded-lg bg-amber-50 text-amber-800 text-sm"><AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />{w}</p>)}
      <div className="overflow-x-auto"><table className="w-full text-sm">
        <thead><tr className="bg-gray-50 text-xs text-gray-600"><th className="text-left px-3 py-2">Frais</th><th className="text-left px-3 py-2">Facturé par</th><th className="text-left px-3 py-2">Coût du stock</th><th className="text-right px-3 py-2">Montant</th>{editable && <th className="w-10" />}</tr></thead>
        <tbody className="divide-y divide-gray-100">
          {!o.costs.length && !o.terms?.included_costs.length && <tr><td colSpan={5} className="px-3 py-6 text-center text-gray-400">Aucun frais annexe</td></tr>}
          {o.costs.map(c => <tr key={c.id}><td className="px-3 py-2.5">{c.label || costLabel(c.type)}<span className="block text-xs text-gray-400">{costLabel(c.type)}{c.invoiceRef && `, facture ${c.invoiceRef}`}</span></td><td className="px-3 py-2.5">{c.bySupplier ? "Le fournisseur" : "Un tiers"}</td><td className="px-3 py-2.5">{c.excluded ? <span className="text-gray-500">Exclu</span> : <span className="text-emerald-700">Imputé</span>}</td><td className="px-3 py-2.5 text-right tabular-nums">{formatCurrency(c.amount, c.currency)}{c.provisional != null && c.provisional !== c.amount && <span className="block text-xs text-gray-500">provisoire : {formatCurrency(c.provisional, c.currency)}</span>}</td>
            {editable && <td><button aria-label={`Retirer ${c.label}`} title="Retirer ce frais" disabled={busy} onClick={() => call(`/api/achats/costs/${c.id}`, { method: "DELETE" })} className="p-1.5 text-gray-400 hover:text-red-600"><Trash2 className="w-4 h-4" /></button></td>}</tr>)}
          {o.terms?.included_costs.map((c, i) => <tr key={`i${i}`} className="text-gray-500"><td className="px-3 py-2.5">{c.label}</td><td className="px-3 py-2.5">Le fournisseur, dans le prix</td><td className="px-3 py-2.5">Déjà dans le prix</td><td className="px-3 py-2.5 text-right tabular-nums">{c.amount == null ? "—" : money(c.amount)}</td>{editable && <td />}</tr>)}
        </tbody>
      </table></div>
      {editable && (form ? (
        <div className="grid sm:grid-cols-6 gap-3 items-end p-4 rounded-lg bg-gray-50">
          <L label="Nature" className="sm:col-span-2"><select className={field} value={form.type} onChange={e => setForm({ ...form, type: e.target.value })}>{COST_TYPES.map(t => <option key={t.value} value={t.value}>{t.label}{EXCLUDED_COSTS.includes(t.value) ? " (exclu du coût)" : ""}</option>)}</select></L>
          <L label="Libellé"><input className={field} value={form.label} onChange={e => setForm({ ...form, label: e.target.value })} /></L>
          <L label="Montant"><input type="number" min="0" step="any" className={field} value={form.amount} onChange={e => setForm({ ...form, amount: e.target.value })} /></L>
          <L label="Devise"><select className={field} value={form.currency} onChange={e => setForm({ ...form, currency: e.target.value })}>{["GNF", "USD", "EUR", "XOF"].map(c => <option key={c}>{c}</option>)}</select></L>
          <L label="Facturé par"><select className={field} value={form.by} onChange={e => setForm({ ...form, by: e.target.value as "supplier" })}><option value="">Choisir…</option><option value="supplier">Le fournisseur</option><option value="third">Un tiers</option></select></L>
          <div className="sm:col-span-6 flex justify-end gap-2"><Button variant="secondary" size="sm" onClick={() => setForm(null)}>Fermer</Button><Button size="sm" disabled={busy} onClick={add}>Enregistrer le frais</Button></div>
        </div>
      ) : <Button variant="secondary" size="sm" onClick={() => setForm({ type: "transport_maritime", label: "", amount: "", currency: o.currency, by: "" })}><Plus className="w-3.5 h-3.5" /> Ajouter un frais</Button>)}
      <div className="grid md:grid-cols-2 gap-4">
        <div className="border border-gray-200 rounded-lg p-4"><h3 className="font-semibold mb-1">Calcul du coût de revient</h3>
          <Row label="Marchandises, remise déduite" value={money(a.net)} /><Row label="Frais imputés" value={money(a.inCost)} />{a.gap !== 0 && <Row label="Écart avec la facture définitive" value={money(a.gap)} />}{a.costTax > 0 && <Row label="TVA non récupérable" value={money(a.costTax)} />}<Row strong label={o.costsFinal ? "Coût de revient définitif" : "Coût de revient prévu"} value={money(a.stockCost)} /><Row label="Frais exclus (assurance, avance de TVA)" value={money(a.excluded)} /><Row label="Frais facturés par des tiers" value={money(a.byThird)} />
          <Row label="État des coûts" value={o.costsFinal ? "Définitifs" : "Provisoires"} />{a.otherCurrency > 0 && <p className="text-xs text-gray-500 pt-2">{a.otherCurrency} frais dans une autre devise, converti(s) dans le coût par produit au taux enregistré.</p>}</div>
        <div className="border border-gray-200 rounded-lg p-4"><h3 className="font-semibold mb-1">Coût de revient unitaire</h3>
          {o.lines.filter(l => !l.service).map(l => <Row key={l.id} label={`${l.code ?? l.name} : prix ${money(l.price)} + frais ${local(l.feePerUnit)}`} value={l.costPerUnit == null ? "Taux de change manquant" : local(l.costPerUnit)} strong />)}
          <p className="text-xs text-gray-500 pt-2">Les frais sont répartis entre les produits au prorata de leur valeur : un produit qui représente 30 % des marchandises porte 30 % des frais. Le coût moyen du stock (CUMP) se consulte sur la fiche du produit.</p></div>
      </div>
    </div>
  )
}

function Receptions({ o, locale, local, remaining, canReceive, onReceive, onFlash }: { o: OrderView; locale: string; local: (v: number | null) => string; remaining: number; canReceive: boolean; onReceive: () => void; onFlash: (f: { ok: boolean; text: string }) => void }) {
  const router = useRouter()
  const { can } = usePerms()
  const ref = useRef<HTMLInputElement>(null)
  const target = useRef<{ url: string; done: string } | null>(null)
  const [busy, setBusy] = useState(false)
  async function send(file: File) {
    if (!target.current) return
    setBusy(true)
    const fd = new FormData(); fd.append("file", file)
    const res = await fetch(target.current.url, { method: "POST", body: fd }).catch(() => null)
    const json = await res?.json().catch(() => ({}))
    setBusy(false)
    onFlash(res?.ok ? { ok: true, text: target.current.done } : { ok: false, text: json?.error ?? "Envoi impossible" })
    if (res?.ok) router.refresh()
  }
  const pick = (url: string, done: string) => { target.current = { url, done }; ref.current?.click() }
  const why = o.stage === "draft" ? "Validez d'abord la commande : un brouillon ne se réceptionne pas." : o.stage === "cancelled" ? "Commande annulée." : remaining <= 0 ? "Tout a été reçu." : !canReceive ? "Vos permissions ne permettent pas d'enregistrer une réception." : null
  return (
    <div className="space-y-4">
      <input ref={ref} type="file" className="hidden" accept="application/pdf,image/jpeg,image/png,image/webp,image/heic" onChange={e => { const f = e.target.files?.[0]; e.target.value = ""; if (f) send(f) }} />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-gray-700"><strong>{o.receptions.length} bon{o.receptions.length > 1 ? "s" : ""} de réception</strong> · {o.lines.map(l => `${l.code ?? l.name} : ${q(l.received)}/${q(l.ordered)} ${receivedIn(l.packaging, !l.service)}`).join(" · ")}</p>
        {why ? <span className="text-sm text-gray-500">{why}</span> : <Button size="sm" onClick={onReceive}>Réceptionner</Button>}
      </div>
      {o.receptions.map(r => (
        <article key={r.id} className="border border-gray-200 rounded-lg">
          <header className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 bg-gray-50 rounded-t-lg">
            <div>{r.documentId ? <a className={`font-semibold ${link}`} href={`/api/stock/documents/${r.documentId}/pdf`} target="_blank" rel="noreferrer">{r.number}</a> : <span className="font-semibold">{r.number}</span>}<span className="ml-2 text-sm text-gray-500">reçu le {dateFr(r.date)}, saisi par {r.by}</span></div>
            {r.documentId ? <a className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-gray-200 bg-white hover:bg-gray-50" href={`/api/stock/documents/${r.documentId}/pdf`} target="_blank" rel="noreferrer"><FileText className="w-3.5 h-3.5" /> Bon de réception PDF</a>
              : <span className="text-xs text-gray-500">Réception antérieure au suivi des documents : pas de PDF</span>}
          </header>
          <div className="px-4 py-3 grid lg:grid-cols-2 gap-4 text-sm">
            <ul className="space-y-1">{r.lines.map((l, i) => <li key={i} className="flex justify-between gap-3"><span>{l.productId && <Link className={`mr-2 ${link}`} href={`/${locale}/stock/produits/${l.productId}`}>{l.code ?? "Fiche"}</Link>}{l.description}<span className="block text-xs text-gray-500">{l.warehouse}{l.cost != null && ` · coût de revient ${local(l.cost)} / u${r.provisional ? " (provisoire)" : l.costInitial != null && l.costInitial !== l.cost ? ` (définitif ; provisoire ${local(l.costInitial)})` : " (définitif)"}`}</span></span><strong className="text-emerald-700">+{q(l.quantity)}</strong></li>)}
              {r.reserves && <li className="text-amber-800 bg-amber-50 rounded px-2 py-1">Réserves : {r.reserves}</li>}</ul>
            <dl className="space-y-2">
              <div className="flex justify-between gap-3"><dt className="text-gray-500">Bon de livraison du fournisseur</dt><dd className="text-right">{r.supplierBl ? `${r.supplierBl}${r.supplierBlDate ? ` du ${dateFr(r.supplierBlDate)}` : ""}` : "Référence non renseignée"}
                {r.supplierFile && (canReceive || o.prices) && <a className={`block ${link}`} href={`/api/achats/${o.id}/receptions/${r.id}/bl-fournisseur`} target="_blank" rel="noreferrer">{r.supplierFile}</a>}
                {canReceive && <button disabled={busy} className={`block ml-auto text-xs ${link}`} onClick={() => pick(`/api/achats/${o.id}/receptions/${r.id}/bl-fournisseur`, "Bon de livraison du fournisseur joint.")}>{r.supplierFile ? "Joindre une autre version" : "Joindre le document"}</button>}</dd></div>
              <div className="flex justify-between gap-3"><dt className="text-gray-500">Notre bon de réception signé</dt><dd className="text-right">{!r.documentId ? "Non suivi" : r.signed ? <a className={link} href={`/api/stock/documents/${r.documentId}/justificatif`} target="_blank" rel="noreferrer">{r.proofName ?? "Déposé"}</a> : <><span className="text-amber-700 font-medium">À déposer</span>{can(["stock.voir", "achats.receptionner"]) && canReceive && <button disabled={busy} className={`flex items-center gap-1 ml-auto text-xs ${link}`} onClick={() => pick(`/api/stock/documents/${r.documentId}/justificatif`, "Bon de réception signé déposé : document clôturé.")}><Upload className="w-3 h-3" /> Déposer le signé</button>}</>}</dd></div>
            </dl>
          </div>
        </article>))}
    </div>
  )
}

function Invoices({ o, locale }: { o: OrderView; locale: string }) {
  const { can } = usePerms()
  const live = o.invoices.filter(i => !i.cancelled)
  const cur = (v: number, c: string) => formatCurrency(v, c)
  return (
    <Card title="Factures fournisseurs" action={can("factures_fournisseurs.gerer") && o.stage !== "draft" && o.stage !== "cancelled" && <Link className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-gray-200 hover:bg-gray-50" href={`/${locale}/comptabilite/factures-fournisseurs/nouveau?order_id=${o.id}`}><Plus className="w-3.5 h-3.5" /> Enregistrer une facture fournisseur</Link>}>
      {!o.invoices.length ? <p className="text-sm text-gray-500">Aucune facture reçue du fournisseur pour cette commande. Elle s&apos;enregistre dès qu&apos;elle arrive, avant ou après la marchandise.</p> : <div className="overflow-x-auto"><table className="w-full text-sm">
        <thead><tr className="bg-gray-50 text-xs text-gray-600"><th className="text-left px-3 py-2">Notre numéro</th><th className="text-left px-3 py-2">N° du fournisseur</th><th className="text-left px-3 py-2">Date</th><th className="text-left px-3 py-2">Réception</th><th className="text-right px-3 py-2">HT</th><th className="text-right px-3 py-2">Taxe</th><th className="text-right px-3 py-2">TTC</th><th className="text-right px-3 py-2">Payé</th><th className="text-right px-3 py-2">Solde à payer</th></tr></thead>
        <tbody className="divide-y divide-gray-100">{o.invoices.map(i => <tr key={i.id} className={i.cancelled ? "text-gray-400 line-through" : ""}><td className="px-3 py-2"><Link className={link} href={`/${locale}/comptabilite/factures-fournisseurs/${i.id}`}>{i.number}</Link></td><td className="px-3 py-2">{i.reference || "Non renseigné"}</td><td className="px-3 py-2">{dateFr(i.date)}</td><td className="px-3 py-2">{i.reception ?? "Commande entière"}</td><td className="px-3 py-2 text-right tabular-nums">{cur(i.ht, i.currency)}</td><td className="px-3 py-2 text-right tabular-nums">{cur(i.tax, i.currency)}</td><td className="px-3 py-2 text-right tabular-nums">{cur(i.ttc, i.currency)}</td><td className="px-3 py-2 text-right tabular-nums">{cur(i.paid, i.currency)}</td><td className="px-3 py-2 text-right tabular-nums font-semibold">{cur(i.cancelled ? 0 : Math.max(0, i.ttc - i.paid), i.currency)}</td></tr>)}</tbody>
      </table></div>}
      {o.amounts && live.length > 0 && live.every(i => i.currency === o.currency) && live.reduce((s, i) => s + i.ht, 0) > o.amounts.ht + 0.5 && <p className="flex gap-2 mt-3 p-3 rounded-lg bg-amber-50 text-amber-800 text-sm"><AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />Le total HT facturé dépasse le montant HT de la commande : vérifiez les factures enregistrées.</p>}
    </Card>
  )
}

function Files({ o, onError }: { o: OrderView; onError: (t: string) => void }) {
  const router = useRouter()
  const { can } = usePerms()
  const ref = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  async function send(file: File) {
    setBusy(true)
    const fd = new FormData(); fd.append("file", file)
    const res = await fetch(`/api/achats/${o.id}/pieces`, { method: "POST", body: fd }).catch(() => null)
    const json = await res?.json().catch(() => ({}))
    setBusy(false)
    if (res?.ok) router.refresh(); else onError(json?.error ?? "Envoi impossible")
  }
  return (
    <Card title="Pièces jointes" action={can("achats.modifier") && <Button size="sm" variant="secondary" disabled={busy} onClick={() => ref.current?.click()}><Paperclip className="w-3.5 h-3.5" /> {busy ? "Envoi…" : "Joindre un fichier"}</Button>}>
      <input ref={ref} type="file" className="hidden" accept="application/pdf,image/jpeg,image/png,image/webp,image/heic" onChange={e => { const f = e.target.files?.[0]; e.target.value = ""; if (f) send(f) }} />
      {o.files.length ? <ul className="space-y-1 text-sm">{o.files.map(f => <li key={f.href} className="flex justify-between gap-3"><a className={link} href={f.href} target="_blank" rel="noreferrer">{f.name}</a><span className="text-xs text-gray-500">{f.info}</span></li>)}</ul> : <p className="text-sm text-gray-400">Aucune pièce jointe (devis, contrat, facture d&apos;un tiers…).</p>}
    </Card>
  )
}

function Notes({ o }: { o: OrderView }) {
  const router = useRouter()
  const { can } = usePerms()
  const [text, setText] = useState("")
  const [state, setState] = useState<{ busy: boolean; error: string | null }>({ busy: false, error: null })
  async function add() {
    if (!text.trim()) return
    setState({ busy: true, error: null })
    const res = await fetch(`/api/achats/${o.id}/notes`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text }) }).catch(() => null)
    const json = await res?.json().catch(() => ({}))
    setState({ busy: false, error: res?.ok ? null : json?.error ?? "Note non enregistrée" })
    if (res?.ok) { setText(""); router.refresh() }
  }
  return (
    <Card title="Notes internes (jamais imprimées)">
      <ul className="space-y-3 text-sm">{o.internalNotes.map(n => <li key={n.id}><p className="text-gray-800 whitespace-pre-wrap">{n.text}</p><span className="text-xs text-gray-500">{n.by}, {new Date(n.at).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short", timeZone: "Africa/Conakry" })}</span></li>)}
        {!o.internalNotes.length && <li className="text-gray-400">Aucune note interne renseignée.</li>}</ul>
      {can("achats.modifier") && <div className="mt-3 space-y-2"><textarea aria-label="Nouvelle note interne" rows={2} className={field} placeholder="Information pour l'équipe…" value={text} onChange={e => setText(e.target.value)} />
        {state.error && <p className="text-sm text-red-600">{state.error}</p>}<div className="flex justify-end"><Button size="sm" variant="secondary" disabled={state.busy || !text.trim()} onClick={add}>Ajouter la note</Button></div></div>}
    </Card>
  )
}

const ACTS: Record<Act, { title: string; text: string; button: string; reason: "none" | "required" | "optional" }> = {
  valider: { title: "Valider la commande ?", text: "Les quantités deviennent des achats à recevoir et le contenu n'est plus modifiable. Rien n'est envoyé au fournisseur : transmettez-lui le bon de commande PDF.", button: "Valider la commande", reason: "none" },
  brouillon: { title: "Revenir au brouillon ?", text: "La commande redevient modifiable et ne compte plus dans les achats à recevoir. Refusé si une réception, une facture fournisseur ou une vente s'appuie dessus.", button: "Revenir au brouillon", reason: "required" },
  annuler: { title: "Annuler la commande ?", text: "La commande reste consultable avec son motif, mais ne compte plus dans les achats à recevoir. Refusé si une réception, une facture fournisseur ou une vente s'appuie dessus.", button: "Annuler la commande", reason: "required" },
  expedition: { title: "Signaler l'expédition", text: "Information facultative donnée par le fournisseur. Le statut de la commande ne change pas et la réception reste possible sans cette étape.", button: "Enregistrer la date", reason: "optional" },
}
function ActionModal({ act, o, today, onClose, onDone }: { act: Act; o: OrderView; today: string; onClose: () => void; onDone: (t: string) => void }) {
  const a = ACTS[act]
  const [reason, setReason] = useState("")
  const [date, setDate] = useState(today)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  async function run() {
    if (a.reason === "required" && !reason.trim()) { setError("Indiquez le motif"); return }
    setBusy(true); setError(null)
    const res = await fetch(`/api/achats/${o.id}/status`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: act, reason, date }) }).catch(() => null)
    const json = await res?.json().catch(() => ({}))
    if (!res?.ok) { setBusy(false); setError(json?.error ?? "Action impossible"); return }
    onDone({ valider: "Commande validée. Elle n'a pas été envoyée au fournisseur.", brouillon: "Commande revenue au brouillon.", annuler: "Commande annulée.", expedition: "Expédition signalée." }[act])
  }
  return (
    <Modal open onClose={onClose} title={a.title}>
      <div className="space-y-4 text-sm text-gray-600">
        <p>{a.text}</p>
        {act === "expedition" && <L label="Date d'expédition *"><input type="date" className={field} value={date} onChange={e => setDate(e.target.value)} /></L>}
        {a.reason !== "none" && <L label={a.reason === "required" ? "Motif *" : "Précision (transporteur, conteneur…)"}><textarea autoFocus rows={2} className={field} value={reason} onChange={e => setReason(e.target.value)} /></L>}
        {error && <p role="alert" className="p-3 rounded-lg bg-red-50 text-red-700">{error}</p>}
        <div className="flex justify-end gap-2"><Button variant="secondary" onClick={onClose}>Fermer</Button><Button variant={act === "annuler" ? "danger" : "primary"} disabled={busy} onClick={run}>{a.button}</Button></div>
      </div>
    </Modal>
  )
}
