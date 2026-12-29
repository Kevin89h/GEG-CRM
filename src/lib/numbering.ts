// Stock document numbers (S-14, stock chantier): numbered by the database (function numero_suivant), with a counter
// locked per company, type and year, initialised on the highest existing number (formats BL/YYYY/NNNNN and
// BL-YYYY-MM-NNNNN included). Two simultaneous validations can no longer obtain the same number.
// Targeted stock deployment: only the stock documents are here; the other numbering rules stay as in production.
type StockDocType = "BL" | "BR" | "BT" | "INV" | "BSI" | "BRC" | "BRF" | "PVR" | "MEX"
type RpcDb = { rpc: (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message: string } | null }> }
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any

async function stockNumber(db: Db, type: StockDocType): Promise<string> {
  const { data, error } = await (db as RpcDb).rpc("numero_suivant", { p_type: type })
  if (error || typeof data !== "string") throw new Error(error?.message ?? "Numérotation indisponible")
  return data
}

/** Purchase receptions: BR/YYYY/NNNNN. */
export async function nextReceptionNumber(db: Db): Promise<string> {
  return stockNumber(db, "BR")
}

/** Delivery notes (from an invoice): BL/YYYY/NNNNN. */
export async function nextDeliveryNoteNumber(db: Db): Promise<string> {
  return stockNumber(db, "BL")
}

/** Delivery notes made directly from a quote: same sequence and format (BL/YYYY/NNNNN) since the stock chantier. */
export async function nextPartialDeliveryNoteNumber(db: Db): Promise<string> {
  return stockNumber(db, "BL")
}

/** Other stock documents: transfer, inventory report, internal issue, customer/supplier return, scrap report. */
export async function nextStockDocumentNumber(db: Db, type: Exclude<StockDocType, "BL" | "BR">): Promise<string> {
  return stockNumber(db, type)
}
