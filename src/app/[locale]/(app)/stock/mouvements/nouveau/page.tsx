import { redirect } from "next/navigation"

// The exceptional move is one of the stock operations (GEG 29/12/2026): same draft, file and validation by an Admin.
// The old address keeps working.
export default async function NouveauMouvementPage({ params, searchParams }: { params: Promise<{ locale: string }>; searchParams: Promise<{ product?: string }> }) {
  const [{ locale }, { product }] = await Promise.all([params, searchParams])
  redirect(`/${locale}/stock/operations?onglet=exceptionnels&nouveau=1${product && /^[0-9a-f-]{36}$/i.test(product) ? `&produit=${product}` : ""}`)
}
