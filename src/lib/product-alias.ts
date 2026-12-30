// Merged sheets (GEG 30/12/2026): an issued document keeps quoting the sheet it was written with; its stock and reservations are
// those of the sheet that was kept. This gives, for ids read on documents, the sheet that holds the stock today. Server only.
import { fetchByIds } from "@/lib/fetch-all"

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function activeSheets(db: any, ids: (string | null | undefined)[]): Promise<(id: string) => string> {
  const rows = await fetchByIds<{ id: string; merged_into: string }>(ids, p => db.from("products").select("id, merged_into").in("id", p).not("merged_into", "is", null).order("id"))
  const map = new Map(rows.map(r => [r.id, r.merged_into]))
  return id => map.get(id) ?? id
}
