// Creation of quotes and invoices (journey 2): same numbers and formats as in production, but
// - two simultaneous creations can no longer collide: the number is unique in the database, the next one is tried;
// - a document whose lines are refused leaves no empty draft behind;
// - a note is stored as a comment line (text only: no product, quantity, price nor stock).
import { dbErrorBody } from "@/lib/stock-engine"

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any
type Table = "sales_orders" | "invoices"
type Row = Record<string, unknown>
export type Created = { ok: true; id: string; number: string } | { ok: false; error: string }

/** First number to try. Quotes: highest DEV-…-n + 1. Invoices: number of invoices + 1 (rules of production, unchanged). */
async function firstSequence(db: Db, table: Table): Promise<number> {
  if (table === "invoices") {
    const { count } = await db.from("invoices").select("id", { count: "exact", head: true })
    return (count ?? 0) + 1
  }
  let max = 0
  for (let from = 0; ; from += 1000) {
    const { data } = await db.from("sales_orders").select("number").ilike("number", "DEV-%").order("id").range(from, from + 999)
    for (const r of (data ?? []) as { number: string }[]) {
      const n = parseInt(r.number.split("-").pop() ?? "", 10)
      if (n > max) max = n
    }
    if ((data ?? []).length < 1000) return max + 1
  }
}

/** Creates a quote or an invoice (draft) with its lines, or nothing at all. */
export async function createSalesDocument(db: Db, table: Table, head: Row, lines: Row[], date = new Date()): Promise<Created> {
  const prefix = `${table === "invoices" ? "FAC" : "DEV"}-${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-`
  const first = await firstSequence(db, table)
  for (let i = 0; i < 50; i++) {
    const number = prefix + String(first + i).padStart(4, "0")
    const { data, error } = await db.from(table).insert([{ ...head, number }]).select("id").single()
    if (error?.code === "23505" && /number/.test(error.message)) continue
    if (error || !data) return { ok: false, error: error ? dbErrorBody(error).error ?? "Création impossible" : "Création impossible" }
    if (lines.length) {
      const key = table === "invoices" ? "invoice_id" : "order_id"
      const { error: lineErr } = await db.from(table === "invoices" ? "invoice_lines" : "sales_order_lines").insert(lines.map(l => ({ ...l, [key]: data.id })))
      if (lineErr) {
        // only the draft this very request has just created
        await db.from(table).delete().eq("id", data.id).eq("status", "draft")
        return { ok: false, error: dbErrorBody(lineErr).error ?? "Lignes refusées" }
      }
    }
    return { ok: true, id: data.id, number }
  }
  return { ok: false, error: "Numérotation indisponible : réessayez." }
}

/** Fields of a comment line: the database refuses anything else than text on it. */
export function commentLine(description: unknown, position: number): Row {
  return { product_id: null, description: String(description ?? "").trim(), quantity: 0, unit_price: 0, discount: 0, position, line_type: "comment" }
}
export const isCommentLine = (l: { line_type?: unknown }) => l.line_type === "comment"

/** Due date of an invoice from the payment terms of its quote (all the choices offered on the quote). */
export function dueDate(terms: string | null | undefined, from: Date): string {
  const t = (terms ?? "").toLowerCase(), m = /^(\d+)j$/.exec(t)
  const days = m ? Number(m[1]) : !t || ["immediate", "immédiat", "immediat", "avance"].includes(t) ? 0 : 30
  const d = new Date(from)
  d.setDate(d.getDate() + days)
  return d.toISOString().split("T")[0]
}
