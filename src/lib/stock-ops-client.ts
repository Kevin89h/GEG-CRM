// Client helper for POST /api/stock/operations (chantier stock). Returns the refusal message of the server/database
// as is (precise French messages: product, warehouse, quantities), with its detail (shortages, similar documents...).
export type StockOpResult<T = Record<string, unknown>> = { ok: true; data: T } | { ok: false; error: string; detail: Record<string, unknown> }

export async function stockOp<T = Record<string, unknown>>(action: string, data: Record<string, unknown> = {}): Promise<StockOpResult<T>> {
  try {
    const res = await fetch("/api/stock/operations", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, ...data }),
    })
    const json = await res.json().catch(() => ({}))
    if (!res.ok) return { ok: false, error: json.error ?? `Erreur ${res.status}`, detail: json }
    return { ok: true, data: json as T }
  } catch {
    return { ok: false, error: "Connexion impossible : rien n'a été enregistré.", detail: {} }
  }
}

/** Shortages returned by the engine, as readable lines. */
export function shortageLines(detail: Record<string, unknown>): string[] {
  const list = (detail.shortages ?? []) as { product?: string; warehouse?: string; available?: number; requested?: number }[]
  return Array.isArray(list) ? list.map(s => `${s.product ?? "Produit"}${s.warehouse ? ` (${s.warehouse})` : ""} : demandé ${s.requested}, disponible ${s.available}`) : []
}
