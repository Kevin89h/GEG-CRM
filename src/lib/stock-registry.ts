// Register of stock moves (server only), shared by the "Mouvements" screen, the stock card and the price tab of a
// product: official reference, exact document type, normalised move type, direction, balance of the depot after the
// move, third party, linked document and, for holders of "stock.valeur" only, the cost kept when the move was made.
// Nothing is written nor corrected: an old adjustment without a recorded direction stays "Sens inconnu" and is
// counted neither as an entry nor as an exit (decision D-B).
import { fetchAll, fetchByIds, joinOne } from "@/lib/fetch-all"
import { depotLabel } from "@/lib/depots"

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any
export interface RegistryRow {
  id: string; at: string
  reference: string | null; docType: string; docHref: string | null
  type: string
  /** Adjustments only: physical count, one-off adjustment, or an older record without origin */
  origin: string | null
  sens: "Entrée" | "Sortie" | "Sens inconnu"
  productId: string; code: string | null; product: string; packaging: string | null
  depotId: string; depot: string; depotKind: string
  entree: number | null; sortie: number | null; inconnu: number | null
  /** Physical balance of the depot for this product after the move, from the first recorded move */
  solde: number
  linked: string | null; linkedHref: string | null
  tiers: string | null; user: string; detail: string | null
  /** Only filled for holders of "stock.valeur" */
  unitCost?: number | null; amount?: number | null
}

type Move = {
  id: string; type: string; product_id: string; from_warehouse_id: string | null; to_warehouse_id: string | null; quantity: number
  reference: string | null; notes: string | null; user_id: string | null; created_at: string; doc_type: string | null; doc_id: string | null
  reason: string | null; direction: string | null; unit_cost: number | null; source_product_id: string | null
}
const COLS = "id, type, product_id, from_warehouse_id, to_warehouse_id, quantity, reference, notes, user_id, created_at, doc_type, doc_id, reason, direction, unit_cost, source_product_id"

/** One single type for every adjustment (GEG 30/12/2026); the origin tells a count from a one-off adjustment */
const ADJUSTMENT = "Ajustement de stock"
const DOC: Record<string, { doc: string; type: string }> = {
  reception: { doc: "Bon de réception", type: "Réception achat" },
  delivery_note: { doc: "Bon de livraison", type: "Livraison client" },
  inventory: { doc: "PV d'inventaire", type: ADJUSTMENT },
  transfer_out: { doc: "Bon de transfert", type: "Transfert, départ" },
  transfer_in: { doc: "Bon de transfert", type: "Transfert, arrivée" },
  internal_consumption: { doc: "Bon de sortie interne", type: "Consommation interne" },
  customer_return: { doc: "Bon de retour client", type: "Retour client" },
  supplier_return: { doc: "Bon de retour fournisseur", type: "Retour fournisseur" },
  exceptional: { doc: "Bon de mouvement exceptionnel", type: "Mouvement exceptionnel" },
  fusion: { doc: "Fusion de fiches", type: "Fusion de fiches" },
  scrap: { doc: "PV de rebut", type: "Mise au rebut" },
}
const LOSS: Record<string, string> = { damaged: "Casse", lost: "Perte", destroyed: "Mise au rebut" }

/** Free text of a move without the cost that older receptions wrote in it (AR-16: never sent with the quantities). */
export function cleanMoveNote(note: string | null): string | null {
  if (!note) return null
  note = note.replace(/[\u2014\u2013]/g, "-")   // older texts: short dash on screen, the record is untouched
  try {
    const j = JSON.parse(note)
    if (j && typeof j === "object") return [j.motif, j.commentaire].filter(Boolean).join(" - ") || null
  } catch { /* plain text */ }
  return note.replace(/\s*[\u2014\u2013-]?\s*PR\s*:\s*[\d\s\u00a0\u202f.,]+\s*[A-Z]{3}(\s*\/\s*u)?/gi, "").replace(/[0-9a-f]{8}-[0-9a-f-]{27}/gi, "").trim() || null
}

export async function loadRegistry(db: Db, opt: { locale: string; productId?: string; types?: string[]; seeValue: boolean }): Promise<RegistryRow[]> {
  const [moves, whs, { data: profiles }] = await Promise.all([
    fetchAll<Move>(() => {
      const q = db.from("stock_moves").select(COLS)
      return (opt.productId ? q.eq("product_id", opt.productId) : q).order("created_at").order("id")
    }),
    fetchAll<{ id: string; name: string; kind: string }>(() => db.from("warehouses").select("id, name, kind").order("id")),
    db.schema("public").from("profiles").select("id, full_name, email"),
  ])
  const wh = new Map(whs.map(w => [w.id, { ...w, name: depotLabel(w.name, w.kind) }]))
  const who = new Map(((profiles ?? []) as { id: string; full_name: string | null; email: string | null }[]).map(p => [p.id, p.full_name || (p.email ?? "").split("@")[0]]))
  const ids = (t: string) => moves.filter(m => m.doc_type === t).map(m => m.doc_id)

  // moves written before the document link existed: the number of the document is in the text of the move
  const poIn = (m: Move) => (!m.doc_id && /(?:Réception|Reception)\s+(PO-[\w-]+)/.exec(m.notes ?? "")?.[1]) || null
  const blIn = (m: Move) => (!m.doc_id && /\b(BL\/\d{4}\/\d+)/.exec(m.notes ?? "")?.[1]) || null
  const blIdIn = (m: Move) => (!m.doc_id && /BL\s*([0-9a-f]{8}-[0-9a-f-]{27})/i.exec(m.notes ?? "")?.[1]) || null
  const poNumbers = [...new Set(moves.map(poIn).filter(Boolean) as string[])]
  const blNumbers = [...new Set(moves.map(blIn).filter(Boolean) as string[])]

  type Bl = { id: string; number: string; invoice_id: string | null; order_id: string | null; account_id: string | null }
  type Po = { id: string; number: string; supplier_name: string | null }
  const BLC = "id, number, invoice_id, order_id, account_id", POC = "id, number, supplier_name"
  const [products, recs, bls, blsByNumber, posByNumber, custRet, suppRet, cons] = await Promise.all([
    fetchByIds<{ id: string; name: string; product_code: string | null; packaging: string | null; packaging_other: string | null }>([...moves.map(m => m.product_id), ...moves.map(m => m.source_product_id)], p => db.from("products").select("id, name, product_code, packaging, packaging_other").in("id", p).order("id")),
    fetchByIds<{ id: string; order_id: string }>(ids("reception"), p => db.from("purchase_receptions").select("id, order_id").in("id", p).order("id")),
    fetchByIds<Bl>([...ids("delivery_note"), ...moves.map(blIdIn)], p => db.from("delivery_notes").select(BLC).in("id", p).order("id")),
    fetchByIds<Bl>(blNumbers, p => db.from("delivery_notes").select(BLC).in("number", p).order("id")),
    fetchByIds<Po>(poNumbers, p => db.from("purchase_orders").select(POC).in("number", p).order("id")),
    fetchByIds<{ id: string; invoice_id: string }>(ids("customer_return"), p => db.from("customer_returns").select("id, invoice_id").in("id", p).order("id")),
    fetchByIds<{ id: string; order_id: string }>(ids("supplier_return"), p => db.from("supplier_returns").select("id, order_id").in("id", p).order("id")),
    fetchByIds<{ id: string; beneficiary: string }>(ids("internal_consumption"), p => db.from("internal_consumptions").select("id, beneficiary").in("id", p).order("id")),
  ])
  const allBl = [...bls, ...blsByNumber]
  const [pos, invoices, orders] = await Promise.all([
    fetchByIds<Po>([...recs.map(r => r.order_id), ...suppRet.map(r => r.order_id)], p => db.from("purchase_orders").select(POC).in("id", p).order("id")),
    fetchByIds<{ id: string; number: string; account: unknown }>([...allBl.map(b => b.invoice_id), ...custRet.map(r => r.invoice_id)], p => db.from("invoices").select("id, number, account:accounts(name)").in("id", p).order("id")),
    fetchByIds<{ id: string; number: string; account: unknown }>(allBl.filter(b => !b.invoice_id).map(b => b.order_id), p => db.from("sales_orders").select("id, number, account:accounts(name)").in("id", p).order("id")),
  ])
  const by = <T extends { id: string }>(rows: T[]) => new Map(rows.map(r => [r.id, r]))
  const P = by(products), R = by(recs), B = by(allBl), O = by([...pos, ...posByNumber]), I = by(invoices), S = by(orders), CR = by(custRet), SR = by(suppRet), C = by(cons)
  const blByNumber = new Map(blsByNumber.map(b => [b.number, b])), poByNumber = new Map(posByNumber.map(o => [o.number, o]))
  const accountOf = (x: { account: unknown } | undefined) => joinOne(x?.account as { name: string } | null)?.name ?? null
  const L = `/${opt.locale}`

  const rows: RegistryRow[] = []
  const balance = new Map<string, number>()
  for (const m of moves) {
    const p = P.get(m.product_id)
    let d = m.doc_type ? DOC[m.doc_type] : undefined
    let ref = m.reference, href: string | null = null, linked: string | null = null, linkedHref: string | null = null, tiers: string | null = null
    const fromPo = (o: Po | undefined) => { if (o) { linked = o.number; linkedHref = `${L}/achats/${o.id}`; tiers = o.supplier_name } }
    const fromBl = (b: Bl | undefined) => {
      if (!b) return
      ref = b.number; href = `${L}/ventes/bons-livraison/${b.id}`
      const i = I.get(b.invoice_id ?? ""), s = S.get(b.order_id ?? "")
      if (i) { linked = i.number; linkedHref = `${L}/ventes/factures/${i.id}` } else if (s) { linked = s.number; linkedHref = `${L}/ventes/devis/${s.id}` }
      tiers = accountOf(i) ?? accountOf(s)
    }
    switch (m.doc_type) {
      case "reception": { const o = O.get(R.get(m.doc_id ?? "")?.order_id ?? ""); fromPo(o); if (o) href = `${L}/achats/${o.id}?onglet=receptions`; break }
      case "delivery_note": fromBl(B.get(m.doc_id ?? "")); break
      case "inventory": if (m.reason === "ajustement") d = { doc: "PV d'ajustement", type: ADJUSTMENT }; href = m.doc_id && m.reference ? `${L}/stock/inventaire?session=${m.doc_id}` : null; break
      case "transfer_out": case "transfer_in": href = `${L}/stock/operations?onglet=transferts&piece=${m.doc_id}`; break
      case "internal_consumption": href = `${L}/stock/operations?onglet=consommations&piece=${m.doc_id}`; tiers = C.get(m.doc_id ?? "")?.beneficiary ?? null; break
      case "exceptional": href = `${L}/stock/operations?onglet=exceptionnels&piece=${m.doc_id}`; break
      case "scrap": href = `${L}/stock/operations?onglet=rebut&piece=${m.doc_id}`; break
      case "supplier_return": href = `${L}/stock/operations?onglet=retours_fournisseur&piece=${m.doc_id}`; fromPo(O.get(SR.get(m.doc_id ?? "")?.order_id ?? "")); break
      case "customer_return": { href = `${L}/stock/operations?onglet=retours_client&piece=${m.doc_id}`; const i = I.get(CR.get(m.doc_id ?? "")?.invoice_id ?? ""); if (i) { linked = i.number; linkedHref = `${L}/ventes/factures/${i.id}`; tiers = accountOf(i) } break }
      default: {
        const po = poIn(m), bl = B.get(blIdIn(m) ?? "") ?? blByNumber.get(blIn(m) ?? "")
        if (m.type === "in" && po) { d = DOC.reception; fromPo(poByNumber.get(po)); if (!linked) linked = po }
        else if (m.type === "out" && (bl || blIn(m))) { d = DOC.delivery_note; if (bl) fromBl(bl); else ref = blIn(m) }
      }
    }
    const type = d?.type ?? (LOSS[m.type] ?? (m.type === "transfer" ? "Transfert" : m.type === "adjustment" ? ADJUSTMENT : m.type === "in" ? "Entrée manuelle" : "Sortie manuelle"))
    const docType = d ? (ref ? d.doc : `${d.doc} (numéro non enregistré)`) : "Mouvement sans document"
    const q = Number(m.quantity), unknown = m.type === "adjustment" && !m.direction
    // one row per depot: an old transfer without a transfer note moves two depots in a single record
    const sides: { wid: string; sign: 1 | -1 | 0 }[] = unknown ? [{ wid: (m.to_warehouse_id ?? m.from_warehouse_id)!, sign: 0 }]
      : m.type === "adjustment" ? [{ wid: (m.to_warehouse_id ?? m.from_warehouse_id)!, sign: m.direction === "-" ? -1 : 1 }]
      : [...(m.from_warehouse_id ? [{ wid: m.from_warehouse_id, sign: -1 as const }] : []), ...(m.to_warehouse_id ? [{ wid: m.to_warehouse_id, sign: 1 as const }] : [])]
    for (const s of sides) {
      if (!s.wid) continue
      const w = wh.get(s.wid), key = `${m.product_id}|${s.wid}`
      balance.set(key, Math.round(((balance.get(key) ?? 0) + s.sign * q) * 1e6) / 1e6)
      const cost = m.unit_cost == null ? null : Number(m.unit_cost)
      rows.push({
        id: `${m.id}${sides.length > 1 ? (s.sign > 0 ? "+" : "-") : ""}`, at: m.created_at, reference: ref, docType, docHref: href,
        type: sides.length > 1 ? (s.sign > 0 ? "Transfert, arrivée" : "Transfert, départ") : type,
        origin: type !== ADJUSTMENT ? null : m.doc_type !== "inventory" ? "Non enregistrée (ancien)" : m.reason === "ajustement" ? "Ajustement ponctuel" : "Inventaire",
        sens: s.sign > 0 ? "Entrée" : s.sign < 0 ? "Sortie" : "Sens inconnu",
        productId: m.product_id, code: p?.product_code ?? null, product: p?.name ?? "-", packaging: (p?.packaging === "Autre" ? p.packaging_other : p?.packaging) ?? null,
        depotId: s.wid, depot: w?.name ?? "-", depotKind: w?.kind ?? "physical",
        entree: s.sign > 0 ? q : null, sortie: s.sign < 0 ? q : null, inconnu: s.sign === 0 ? q : null, solde: balance.get(key)!,
        linked, linkedHref, tiers, user: who.get(m.user_id ?? "") ?? "-",
        detail: [cleanMoveNote(m.notes), m.reason && m.reason !== m.notes && m.reason !== "ajustement" ? m.reason : null, m.source_product_id && m.doc_type !== "fusion" ? `pièce établie sur l'ancienne fiche ${P.get(m.source_product_id)?.product_code ?? ""}`.trim() : null].filter(Boolean).join(" - ") || null,
        ...(opt.seeValue ? { unitCost: cost, amount: cost == null || s.sign === 0 ? null : s.sign * q * cost } : {}),
      })
    }
  }
  return opt.types ? rows.filter(r => opt.types!.includes(r.type)) : rows
}
