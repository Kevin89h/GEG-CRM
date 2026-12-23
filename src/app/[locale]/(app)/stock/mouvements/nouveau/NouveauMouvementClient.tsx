"use client"

import { useState } from "react"
import Link from "next/link"
import { ArrowDownToLine, ArrowUpFromLine } from "lucide-react"
import { Button } from "@/components/ui/Button"
import { Modal } from "@/components/ui/Modal"
import { ProductSelect, productText, type PickProduct } from "@/components/purchase/ProductSelect"
import { StockTitle } from "@/components/stock/StockNav"
import { cn } from "@/lib/utils"

const input = "w-full px-3 py-2 text-sm border border-gray-200 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
const TYPES = [{ key: "in", label: "Entrée", icon: ArrowDownToLine, hint: "Ajoute des unités à un dépôt" }, { key: "out", label: "Sortie", icon: ArrowUpFromLine, hint: "Retire des unités d'un dépôt" }] as const

export default function NouveauMouvementClient({ locale, depots, products, stock, initialProduct }: { locale: string; depots: { id: string; name: string }[]; products: PickProduct[]; stock: Record<string, Record<string, number>>; initialProduct: string }) {
  const [type, setType] = useState<"" | "in" | "out">("")
  const [product, setProduct] = useState(initialProduct), [depot, setDepot] = useState(""), [quantity, setQuantity] = useState(""), [reason, setReason] = useState("")
  const [ask, setAsk] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null), [done, setDone] = useState<string | null>(null)
  const p = products.find(x => x.id === product), there = product && depot ? stock[product]?.[depot] ?? 0 : null, q = Number(quantity)
  const missing = !type ? "Choisissez une entrée ou une sortie." : !product ? "Choisissez un produit." : !depot ? "Choisissez un dépôt." : !(q > 0) ? "Saisissez une quantité supérieure à zéro."
    : type === "out" && there != null && q > there ? `Stock insuffisant : ${there.toLocaleString("fr")} dans ce dépôt.` : !reason.trim() ? "Indiquez le motif." : null
  async function save() {
    setBusy(true); setError(null)
    try {
      const res = await fetch("/api/stock/mouvement", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({
        type, product_id: product, quantity: q, reason: reason.trim(), notes: reason.trim(), from_warehouse_id: type === "out" ? depot : null, to_warehouse_id: type === "in" ? depot : null }) })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) { setError(json.error ?? `Erreur ${res.status} : rien n'a été enregistré`); return }
      setDone(`${type === "in" ? "Entrée" : "Sortie"} de ${q.toLocaleString("fr")} enregistrée pour ${p?.code ?? p?.name}, ${depots.find(d => d.id === depot)?.name}.`)
      setType(""); setProduct(""); setDepot(""); setQuantity(""); setReason("")
    } catch { setError("Connexion impossible : rien n'a été enregistré") } finally { setBusy(false); setAsk(false) }
  }
  return (
    <div className="max-w-2xl space-y-4">
      <StockTitle title="Entrée ou sortie exceptionnelle" subtitle="Réservée aux cas sans document. Un achat, une vente, un transfert, un inventaire, un retour ou une casse passe par son propre document." />
      {done && <p role="status" className="text-sm text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-4 py-2.5">{done} <Link className="text-blue-700 hover:underline" href={`/${locale}/stock/mouvements`}>Voir les mouvements</Link></p>}
      <section className="bg-white rounded-xl border border-gray-200 shadow-sm p-5 space-y-4 text-sm font-medium text-gray-700">
        <div className="grid grid-cols-2 gap-3">{TYPES.map(t => (
          <button key={t.key} type="button" aria-pressed={type === t.key} onClick={() => { setType(t.key); setDone(null) }} className={cn("flex items-start gap-3 p-3 rounded-lg border text-left", type === t.key ? "border-blue-600 bg-blue-50 text-blue-800" : "border-gray-200 hover:bg-gray-50")}>
            <t.icon className="w-4 h-4 mt-0.5" /><span>{t.label}<span className="block text-xs font-normal text-gray-500">{t.hint}</span></span></button>))}</div>
        <div><span className="block mb-1">Produit</span><ProductSelect label="Produit" products={products} value={product || null} onPick={x => setProduct(x.id)} /></div>
        <div className="grid sm:grid-cols-2 gap-4">
          <label>Dépôt<select className={`${input} mt-1 font-normal`} value={depot} onChange={e => setDepot(e.target.value)}><option value="">Choisir un dépôt…</option>{depots.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}</select>{there != null && <span className="block text-xs font-normal text-gray-500 mt-1">{there.toLocaleString("fr")} dans ce dépôt actuellement</span>}</label>
          <label>Quantité<input type="number" min="0" step="any" className={`${input} mt-1 font-normal`} value={quantity} onChange={e => setQuantity(e.target.value)} /></label>
        </div>
        <label className="block">Motif<textarea rows={2} className={`${input} mt-1 font-normal`} value={reason} onChange={e => setReason(e.target.value)} /></label>
        {type === "in" && <p className="text-xs font-normal text-gray-500">Une entrée exceptionnelle n&apos;a pas de coût justifié : elle reste « Non valorisé » jusqu&apos;à sa valorisation par un Admin.</p>}
        {error && <p role="alert" className="font-normal text-red-700 bg-red-50 rounded-lg px-3 py-2">{error}</p>}
        <div className="flex items-center justify-end gap-3">{missing && <span className="text-xs font-normal text-gray-500">{missing}</span>}<Button disabled={!!missing || busy} onClick={() => { setError(null); setAsk(true) }}>Continuer</Button></div>
      </section>
      <Modal open={ask} onClose={() => setAsk(false)} title={`Confirmer ${type === "in" ? "l'entrée" : "la sortie"}`}>
        <p className="text-sm text-gray-700">{p && productText(p)}<br />{depots.find(d => d.id === depot)?.name} : {there?.toLocaleString("fr")} → <strong>{((there ?? 0) + (type === "in" ? q : -q)).toLocaleString("fr")}</strong><br />Motif : {reason}</p>
        <div className="flex justify-end gap-2 mt-5"><Button variant="secondary" onClick={() => setAsk(false)}>Revenir</Button><Button disabled={busy} onClick={save}>{busy ? "Enregistrement…" : "Confirmer"}</Button></div>
      </Modal>
    </div>
  )
}
