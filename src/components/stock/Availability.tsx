"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { InfoTip } from "@/components/ui/InfoTip"
import { Modal } from "@/components/ui/Modal"
import { dateFr } from "@/components/ui/DataTable"
import type { Availability, AvailabilityDetail } from "@/lib/stock-availability"

const n = (v: number) => v.toLocaleString("fr", { maximumFractionDigits: 3 })
export const AVAILABILITY_CARDS: { key: keyof Availability; label: string; hint: string }[] = [
  { key: "physique", label: "Physique", hint: "Présent dans les dépôts" },
  { key: "reserve", label: "Réservé", hint: "Vendu, pas encore livré" },
  { key: "immediat", label: "Disponible immédiatement", hint: "Physique - réservé" },
  { key: "achats", label: "Achats à recevoir", hint: "Commandes validées, reste à recevoir" },
  { key: "commerciale", label: "Disponible à terme", hint: "Avec les achats à recevoir" },
]

export function AvailabilityCards({ values, onOpen, extra, note }: { values: Availability; onOpen?: () => void; extra?: { label: string; value: React.ReactNode; hint: string }; note?: string }) {
  const card = "flex-1 min-w-[150px] bg-white rounded-xl border border-gray-200 shadow-sm px-4 py-3 text-left"
  return (
    <div>
      <div className="flex flex-wrap gap-3">
        {AVAILABILITY_CARDS.map(c => {
          const body = <>
            <span className="block text-xs font-semibold text-gray-600">{c.label}</span>
            <span className={`block text-2xl font-bold mt-0.5 tabular-nums ${values[c.key] < 0 ? "text-red-600" : "text-blue-700"}`} data-testid={`dispo-${c.key}`}>{n(values[c.key])}</span>
            <span className="block text-xs text-gray-500 mt-0.5">{c.hint}</span></>
          return onOpen ? <button key={c.key} type="button" title="Voir le détail du calcul" onClick={onOpen} className={`${card} hover:border-blue-300`}>{body}</button> : <div key={c.key} className={card}>{body}</div>
        })}
        {extra && <div className={card}><span className="block text-xs font-semibold text-gray-600">{extra.label}</span><span className="block text-xl font-bold mt-1 text-gray-900 tabular-nums">{extra.value}</span><span className="block text-xs text-gray-500 mt-0.5">{extra.hint}</span></div>}
      </div>
      {note && <p className="text-xs text-gray-500 mt-2">{note}</p>}
    </div>
  )
}

const Row = ({ sign, label, value, strong }: { sign?: string; label: string; value: number; strong?: boolean }) => (
  <div className={`flex justify-between py-1.5 ${strong ? "font-semibold text-gray-900 border-t border-gray-200" : "text-gray-700"}`}><span>{sign && <span className="inline-block w-4 text-gray-400">{sign}</span>}{label}</span><span className="tabular-nums">{n(value)}</span></div>
)

/** The four figures of a product sheet (GEG 31/12/2026). Same calculation as everywhere else, only grouped differently. */
export function SheetFigures({ values, price, onOpen }: { values: Availability | null; price: string | null; onOpen: () => void }) {
  const card = "flex flex-col justify-start bg-white rounded-xl border border-gray-200 px-4 py-2.5 text-left min-w-0", label = "block text-xs font-semibold text-gray-600"
  const figure = (k: keyof Availability, name: string, sub: React.ReactNode, title: string) => <button type="button" title={title} onClick={onOpen} className={`${card} hover:border-blue-300`}>
    <span className={label}>{name}</span><span className={`block text-2xl leading-8 font-bold tabular-nums ${values![k] < 0 ? "text-red-600" : "text-blue-700"}`} data-testid={`dispo-${k}`}>{n(values![k])}</span><span className="block text-xs text-gray-500">{sub}</span></button>
  if (!values && price == null) return null
  return (
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3" data-testid="indicateurs">
      {values && <>
        {figure("immediat", "Disponible immédiatement", <>Physique <b className="text-gray-700" data-testid="dispo-physique">{n(values.physique)}</b> · Réservé <b className="text-gray-700" data-testid="dispo-reserve">{n(values.reserve)}</b></>, "Physique - réservé. Voir le détail")}
        {figure("achats", "Achats à recevoir", "Commandes validées", "Reste à recevoir sur les commandes validées. Voir le détail")}
        {figure("commerciale", "Disponible à terme", "Achats à recevoir compris", "Physique + transit + achats à recevoir - réservé. Voir le détail")}
      </>}
      {price != null && <div className={card}><span className={label}>Prix de vente indicatif HT</span><span className="block text-xl leading-8 font-bold text-gray-900 tabular-nums" data-testid="prix-vente">{price}</span><span className="block text-xs text-gray-500">Proposé sur les devis</span></div>}
    </div>
  )
}

const box = "bg-white rounded-xl border border-gray-200 px-4 py-3 text-sm"
const linkCls = "font-medium text-blue-700 hover:underline"
export function PurchaseList({ d, locale }: { d: AvailabilityDetail; locale: string }) {
  const open = d.purchases.filter(p => p.remaining > 0), other = d.purchases.filter(p => p.remaining <= 0)
  return <>
    {!open.length && <p className="text-gray-500">Aucun achat à recevoir.</p>}
    {open.length > 0 && <ul className="divide-y divide-gray-100">{open.map((p, i) => <li key={i} className="flex justify-between gap-3 py-1.5"><span><Link className={linkCls} href={`/${locale}/achats/${p.id}`}>{p.number}</Link> {p.supplier}<span className="block text-xs text-gray-500">{p.stage} · {n(p.received)}/{n(p.ordered)} reçus{p.expected ? ` · arrivée prévue le ${dateFr(p.expected)}` : ""} · dépôt choisi à la réception</span></span><span className="font-semibold tabular-nums">{n(p.remaining)}</span></li>)}</ul>}
    {other.length > 0 && <details className="mt-2"><summary className="text-xs text-blue-700 cursor-pointer">Commandes qui ne comptent pas ({other.length})</summary>
      <ul className="mt-1 text-xs text-gray-600 space-y-1">{other.map((p, i) => <li key={i}><Link className={linkCls} href={`/${locale}/achats/${p.id}`}>{p.number}</Link> : {p.stage.toLowerCase()}, {n(p.received)}/{n(p.ordered)} reçus, reste compté 0</li>)}</ul></details>}
  </>
}
export function CommitmentList({ d, locale }: { d: AvailabilityDetail; locale: string }) {
  if (!d.commitments.length) return <p className="text-gray-500">Aucune vente en attente de livraison.</p>
  return <ul className="divide-y divide-gray-100">{d.commitments.map((c, i) => <li key={i} className="flex justify-between gap-3 py-1.5"><span><Link className={linkCls} href={`/${locale}/ventes/${c.kind === "devis" ? "devis" : "factures"}/${c.id}`}>{c.number}</Link> {c.client}<span className="block text-xs text-gray-500">{c.kind === "devis" ? "Devis accepté" : "Facture émise"}, reste à livrer</span></span><span className="font-semibold tabular-nums">{n(c.quantity)}</span></li>)}</ul>
}
const TransitList = ({ d, locale }: { d: AvailabilityDetail; locale: string }) => <ul>{d.transit.map((x, i) => <li key={i} className="flex justify-between py-1"><span><Link className={linkCls} href={`/${locale}/stock/operations?onglet=transferts&piece=${x.id}`}>{x.number ?? "Transfert"}</Link> {x.from} → {x.to}</span><span>{n(x.quantity)}</span></li>)}</ul>

/** Availability tab of the sheet: the documents behind the figures. The stock per warehouse is in the overview, not repeated here. */
export function SheetAvailability({ d, locale }: { d: AvailabilityDetail; locale: string }) {
  const t = d.totals
  return (
    <div className="space-y-4">
      <p className={`${box} text-gray-700`} data-testid="calcul-dispo">Physique <b>{n(t.physique)}</b>{t.transit !== 0 && <> + en transit <b>{n(t.transit)}</b></>} + achats à recevoir <b>{n(t.achats)}</b> - réservé <b>{n(t.reserve)}</b> = disponible à terme <b className={t.commerciale < 0 ? "text-red-600" : "text-blue-700"}>{n(t.commerciale)}</b></p>
      {d.transit.length > 0 && <section className={box}><h3 className="font-semibold text-gray-900 mb-1">En transit entre deux dépôts : {n(t.transit)}</h3><TransitList d={d} locale={locale} /></section>}
      <div className="grid md:grid-cols-2 gap-4 items-start">
        <section className={box}><h3 className="font-semibold text-gray-900 mb-1">Achats à recevoir : {n(t.achats)}</h3><PurchaseList d={d} locale={locale} /></section>
        <section className={box}><h3 className="font-semibold text-gray-900 mb-1">Ventes réservées : {n(t.reserve)}<InfoTip text="Une réservation vaut pour toute la société : le dépôt est choisi au moment de la livraison." /></h3><CommitmentList d={d} locale={locale} /></section>
      </div>
    </div>
  )
}

/** Every unit of the availability, with the document it comes from. */
export function AvailabilityBreakdown({ d, locale }: { d: AvailabilityDetail; locale: string }) {
  const t = d.totals
  return (
    <div className="space-y-5 text-sm" data-testid="calcul-dispo">
      <div className="rounded-lg bg-gray-50 border border-gray-200 px-4 py-2">
        <Row label="Physique (tous les dépôts)" value={t.physique} />
        {t.transit !== 0 && <Row sign="+" label="En transit entre deux dépôts" value={t.transit} />}
        <Row sign="+" label="Achats validés restant à recevoir" value={t.achats} />
        <Row sign="-" label="Ventes engagées restant à livrer" value={t.reserve} />
        <Row label="Disponible à terme" value={t.commerciale} strong />
      </div>
      <section>
        <h3 className="font-semibold text-gray-900 mb-1">Physique : {n(t.physique)}</h3>
        <ul className="divide-y divide-gray-100">{d.depots.filter(w => w.kind === "physical").map(w => <li key={w.id} className="flex justify-between py-1"><span>{w.name}{!w.active && " (inactif, non compté)"}</span><span className="tabular-nums">{n(w.quantity)}</span></li>)}</ul>
        {d.depots.filter(w => w.kind !== "physical").map(w => <p key={w.id} className="text-xs text-amber-700 mt-1">{w.name} : {n(w.quantity)}, non compté dans le physique.</p>)}
      </section>
      {d.transit.length > 0 && <section><h3 className="font-semibold text-gray-900 mb-1">En transit entre deux dépôts : {n(t.transit)}</h3>
        <TransitList d={d} locale={locale} /></section>}
      <section>
        <h3 className="font-semibold text-gray-900 mb-1">Achats à recevoir : {n(t.achats)}</h3>
        <PurchaseList d={d} locale={locale} />
      </section>
      <section>
        <h3 className="font-semibold text-gray-900 mb-1">Réservé : {n(t.reserve)}</h3>
        <CommitmentList d={d} locale={locale} />
        <p className="text-xs text-gray-500 mt-1">Une réservation vaut pour toute la société : le dépôt est choisi au moment de la livraison.</p>
      </section>
    </div>
  )
}

export function AvailabilityModal({ product, locale, onClose }: { product: { id: string; label: string } | null; locale: string; onClose: () => void }) {
  const [got, setGot] = useState<{ id: string; d?: AvailabilityDetail; error?: string } | null>(null)
  const id = product?.id
  useEffect(() => {
    if (!id) return
    let live = true
    fetch(`/api/stock/disponibilite/detail?product=${id}`).then(async r => { const j = await r.json(); if (live) setGot(r.ok ? { id, d: j } : { id, error: j.error ?? "Détail indisponible" }) })
      .catch(() => { if (live) setGot({ id, error: "Connexion impossible : détail indisponible" }) })
    return () => { live = false }
  }, [id])
  const cur = got && got.id === id ? got : null
  return (
    <Modal open={!!product} onClose={onClose} title="Détail du calcul" className="max-w-2xl">
      <p className="text-sm font-medium text-gray-700 mb-3">{product?.label}</p>
      {cur?.error && <p className="text-sm text-red-600">{cur.error}</p>}
      {!cur && <p className="text-sm text-gray-500">Chargement…</p>}
      {cur?.d && <AvailabilityBreakdown d={cur.d} locale={locale} />}
    </Modal>
  )
}
