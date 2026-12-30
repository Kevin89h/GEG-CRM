import { createCompanyClient } from "@/lib/company"
import { fetchAll } from "@/lib/fetch-all"
import { depotLabel, depotPlace } from "@/lib/depots"
import EntrepotsClient, { type DepotCard } from "./EntrepotsClient"

// Depots of the active company, active or not, as cards (GEG 30/12/2026). Everything else is on the sheet of the depot.
export default async function EntrepotsPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params
  const { db } = await createCompanyClient()
  const whs = await fetchAll<{ id: string; name: string; city: string | null; kind: string; is_active: boolean }>(() => db.from("warehouses").select("id, name, city, kind, is_active").order("name").order("id"))
  const cards: DepotCard[] = whs.map(w => ({ id: w.id, kind: w.kind, active: w.is_active, place: w.kind === "physical" ? depotPlace(w.name, w.city) : depotLabel(w.name, w.kind) }))
  return <EntrepotsClient locale={locale} cards={cards} />
}
