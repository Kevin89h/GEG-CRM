import { createCompanyClient } from "@/lib/company"
import { fetchAll, fetchByIds } from "@/lib/fetch-all"
import Link from "next/link"
import { formatDate } from "@/lib/utils"
import { Badge } from "@/components/ui/Badge"
import { getLocale } from "next-intl/server"

interface Note { id: string; number: string; status: string; invoice_id: string | null; order_id: string | null; account_id: string | null; delivery_date: string | null; created_at: string }

const statusColors: Record<string, "gray" | "blue" | "green" | "red"> = {
  draft: "gray",
  confirmed: "blue",
  delivered: "green",
  cancelled: "red",
}

const statusLabels: Record<string, string> = {
  draft: "En cours",
  confirmed: "Confirmé",
  delivered: "Livré",
  cancelled: "Annulé",
}

export default async function BonsLivraisonPage({ searchParams }: { searchParams: Promise<{ order?: string }> }) {
  const { db } = await createCompanyClient()
  const locale = await getLocale()
  // opened from a quote: only its delivery notes
  const { order } = await searchParams
  const orderId = order && /^[0-9a-f-]{36}$/i.test(order) ? order : null

  const [bons, accounts] = await Promise.all([
    fetchAll<Note>(() => {
      const q = db.from("delivery_notes").select("id, number, status, invoice_id, order_id, account_id, delivery_date, created_at")
      return (orderId ? q.eq("order_id", orderId) : q).order("created_at", { ascending: false }).order("id")
    }),
    fetchAll<{ id: string; name: string }>(() => db.from("accounts").select("id, name").order("id")),
  ])

  const accountMap: Record<string, string> = {}
  for (const a of accounts) accountMap[a.id] = a.name

  // notes without a customer of their own: the customer of their invoice, else of their quote
  const orphans = bons.filter(b => !b.account_id)
  type Src = { id: string; account_id: string | null; number: string }
  const [invoices, orders] = await Promise.all([
    fetchByIds<Src>(orphans.map(b => b.invoice_id), p => db.from("invoices").select("id, account_id, number").in("id", p).order("id")),
    fetchByIds<Src>([...orphans.filter(b => !b.invoice_id).map(b => b.order_id), orderId], p => db.from("sales_orders").select("id, account_id, number").in("id", p).order("id")),
  ])
  const source = new Map([...invoices, ...orders].map(s => [s.id, s]))
  const quote = orderId ? source.get(orderId) : null

  const list = bons.map(b => {
    const account = b.account_id ?? source.get(b.invoice_id ?? b.order_id ?? "")?.account_id
    return { ...b, client_name: account ? (accountMap[account] ?? "-") : "-" }
  })

  return (
    <div className="p-6 max-w-6xl mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
        <h1 className="text-2xl font-bold">Bons de livraison{quote ? ` du devis ${quote.number}` : ""}</h1>
        {quote && (
          <div className="flex gap-4 text-sm">
            <Link className="text-blue-600 hover:underline" href={`/${locale}/ventes/devis/${quote.id}`}>Retour au devis</Link>
            <Link className="text-blue-600 hover:underline" href={`/${locale}/ventes/bons-livraison`}>Tous les bons</Link>
          </div>
        )}
      </div>

      {list.length === 0 ? (
        <div className="text-center py-20 text-gray-500">
          Aucun bon de livraison
        </div>
      ) : (
        <div className="bg-white rounded-xl border overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 border-b">
              <tr>
                <th className="text-left px-4 py-3 font-medium text-gray-600">Numéro</th>
                <th className="text-left px-4 py-3 font-medium text-gray-600">Client</th>
                <th className="text-left px-4 py-3 font-medium text-gray-600">Date livraison</th>
                <th className="text-left px-4 py-3 font-medium text-gray-600">Créé le</th>
                <th className="text-left px-4 py-3 font-medium text-gray-600">Statut</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {list.map(b => (
                <tr key={b.id} className="hover:bg-gray-50 transition-colors">
                  <td className="px-4 py-3">
                    <Link
                      href={`/${locale}/ventes/bons-livraison/${b.id}`}
                      className="font-medium text-blue-600 hover:underline"
                    >
                      {b.number}
                    </Link>
                  </td>
                  <td className="px-4 py-3 text-gray-700">{b.client_name}</td>
                  <td className="px-4 py-3 text-gray-500">
                    {b.delivery_date ? formatDate(b.delivery_date) : "-"}
                  </td>
                  <td className="px-4 py-3 text-gray-500">{formatDate(b.created_at)}</td>
                  <td className="px-4 py-3">
                    <Badge variant={statusColors[b.status] ?? "gray"}>
                      {statusLabels[b.status] ?? b.status}
                    </Badge>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
