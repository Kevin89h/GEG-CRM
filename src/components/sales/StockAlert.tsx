"use client"

// Commercial availability of the goods of a quote or an invoice (AR-1). The figures are those the database checks when the
// quote is confirmed or the invoice emitted: physical stock + expected (transit, purchases to receive) − reserved by the OTHER
// documents. The stock is shown PER WAREHOUSE and no warehouse is chosen here. Services are never checked (R5).
// Internal screen only: nothing of this is printed.
import { useEffect, useMemo, useState } from "react"
import { AlertTriangle } from "lucide-react"
import { formatNumber } from "@/lib/utils"

export interface Availability {
  name: string
  /** not followed in stock (consumable, service, discount): never checked */
  service: boolean
  /** label of the article type */
  type?: string
  total: number
  /** reserved by the other documents */
  autres: number
  /** in transit + purchases to receive */
  attendu: number
  immediat: number
  commercial: number
  warehouses: { id: string; name: string; quantity: number }[]
  product_code?: string | null
  brand?: string | null
  packaging?: string | null
  unit?: string | null
}

interface StockAlertProps {
  lines: { product_id: string | null | undefined; quantity: number | string }[]
  /** Optional: receives the availability data once loaded (e.g. to flag services in a table) */
  onAvailability?: (data: Record<string, Availability>) => void
  className?: string
  /** The document shown: its own reservation is not counted against it */
  devis?: string
  facture?: string
  /** What the database will refuse beyond the availability (nothing for a document already emitted) */
  action?: string
}

export default function StockAlert({ lines, onAvailability, className = "", devis, facture, action }: StockAlertProps) {
  const [data, setData] = useState<Record<string, Availability>>({})

  // Requested quantity per product (several lines of the same product are added up)
  const requested = useMemo(() => {
    const m = new Map<string, number>()
    for (const l of lines) {
      if (!l.product_id) continue
      const q = typeof l.quantity === "number" ? l.quantity : parseFloat(l.quantity) || 0
      m.set(l.product_id, (m.get(l.product_id) ?? 0) + q)
    }
    return m
  }, [lines])

  const idsKey = useMemo(() => [...requested.keys()].sort().join(","), [requested])

  useEffect(() => {
    // No product: nothing to fetch (alerts are computed from the requested lines, so stale data shows nothing)
    if (!idsKey) return
    const ctrl = new AbortController()
    fetch(`/api/stock/disponibilite?ids=${encodeURIComponent(idsKey)}${devis ? `&devis=${devis}` : ""}${facture ? `&facture=${facture}` : ""}`, { signal: ctrl.signal })
      .then(r => (r.ok ? r.json() : { products: {} }))
      .then(json => {
        const products = (json.products ?? {}) as Record<string, Availability>
        setData(products)
        onAvailability?.(products)
      })
      // Without "stock.voir" (403) or on network error: no alert, the document can still be saved
      .catch(() => {})
    return () => ctrl.abort()
    // onAvailability is a callback prop: refetch only when the set of products changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idsKey, devis, facture])

  const alerts = [...requested.entries()].flatMap(([id, qty]) => {
    const a = data[id]
    if (!a || a.service || qty <= 0) return []
    const maxOne = a.warehouses.reduce((m, w) => Math.max(m, w.quantity), 0)
    const level = qty > a.commercial ? "short" as const : qty > a.immediat ? "wait" as const : qty > maxOne ? "split" as const : null
    return level ? [{ id, a, qty, level }] : []
  })

  // A2: stock total and per warehouse of every goods product of the document (internal screen only, never printed)
  const goods = [...requested.keys()].map(id => ({ id, a: data[id] })).filter(x => x.a && !x.a.service)
  if (alerts.length === 0 && goods.length === 0) return null

  return (
    <div className={`space-y-2 ${className}`}>
      {goods.length > 0 && (
        <div className="rounded-lg border border-gray-200 bg-gray-50 px-4 py-2 text-xs text-gray-600" data-testid="stock-availability">
          <p className="font-semibold text-gray-700 mb-0.5">Disponibilité (information interne, jamais imprimée)</p>
          {goods.map(({ id, a }) => (
            <p key={id}>
              <span className="font-medium text-gray-800">{[a.product_code, a.name].filter(Boolean).join(" ")}</span>
              {[a.brand, a.packaging, a.packaging ? null : a.unit ? `unité : ${a.unit}` : null].filter(Boolean).length > 0 && <> ({[a.brand, a.packaging, a.packaging ? null : a.unit ? `unité : ${a.unit}` : null].filter(Boolean).join(" · ")})</>}
              {" - "}en stock <strong>{formatNumber(a.total)}</strong>
              {a.total !== 0 && ` (${a.warehouses.filter(w => w.quantity !== 0).map(w => `${w.name} : ${formatNumber(w.quantity)}`).join(" · ")})`}
              {a.attendu !== 0 && ` · attendu ${formatNumber(a.attendu)}`}
              {a.autres !== 0 && ` · réservé pour d'autres clients ou documents ${formatNumber(a.autres)}`}
              {" · "}disponible pour ce document <strong className={a.commercial < 0 ? "text-red-700" : "text-gray-900"}>{formatNumber(a.commercial)}</strong>
            </p>
          ))}
        </div>
      )}
      {alerts.map(({ id, a, qty, level }) => (
        <div key={id} role="status" data-testid={`stock-${level}`} className={`flex items-start gap-2 rounded-lg border px-4 py-3 text-sm ${level === "short" ? "border-red-300 bg-red-50 text-red-900" : "border-amber-300 bg-amber-50 text-amber-900"}`}>
          <AlertTriangle className={`w-4 h-4 mt-0.5 shrink-0 ${level === "short" ? "text-red-600" : "text-amber-600"}`} />
          <div className="space-y-0.5">
            <p className="font-semibold">
              {level === "short" ? "Disponibilité insuffisante" : level === "wait" ? "À livrer après réception" : "Aucun dépôt ne couvre seul la quantité"} - {a.name}
            </p>
            {level === "short" && <p>Demandé : <strong>{formatNumber(qty)}</strong> · disponible : <strong>{formatNumber(Math.max(a.commercial, 0))}</strong> · manque : <strong>{formatNumber(qty - a.commercial)}</strong>.{action ? ` ${action} tant que ce manque n'est pas couvert par un stock ou un achat validé.` : ""}</p>}
            {level === "wait" && <p>{formatNumber(Math.max(a.immediat, 0))} livrable(s) tout de suite sur {formatNumber(qty)}. Le reste est couvert par la marchandise attendue ({formatNumber(a.attendu)}).</p>}
            {level === "split" && <p>Quantité demandée : {formatNumber(qty)}. La livraison pourra être répartie sur plusieurs dépôts.</p>}
          </div>
        </div>
      ))}
    </div>
  )
}
