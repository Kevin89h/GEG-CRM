// Complete reading of a table or view: the API returns at most 1,000 rows per call, so every list of the stock and
// purchase screens is read page by page. An error is thrown, never hidden behind a truncated list.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function fetchAll<T = Record<string, unknown>>(build: () => any): Promise<T[]> {
  const rows: T[] = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await build().range(from, from + 999)
    if (error) throw new Error(error.message)
    rows.push(...((data ?? []) as T[]))
    if (!data || data.length < 1000) return rows
  }
}

/** Same reading for a list of ids, split so that the request address stays short. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function fetchByIds<T = Record<string, unknown>>(ids: (string | null | undefined)[], build: (part: string[]) => any): Promise<T[]> {
  const list = [...new Set(ids.filter(Boolean) as string[])]
  const parts: string[][] = []
  for (let i = 0; i < list.length; i += 150) parts.push(list.slice(i, i + 150))
  return (await Promise.all(parts.map(p => fetchAll<T>(() => build(p))))).flat()
}

export const joinOne = <T,>(v: T | T[] | null | undefined): T | null => (Array.isArray(v) ? v[0] ?? null : v ?? null)
