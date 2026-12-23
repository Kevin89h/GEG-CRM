import { redirect } from "next/navigation"

// Losses, breakages and scraps are read in the single register of moves (REC-052, REC-066); a new one is recorded by
// a scrap report validated by an Admin (AR-5). The old address keeps working.
export default async function PertesPage({ params }: { params: Promise<{ locale: string }> }) {
  redirect(`/${(await params).locale}/stock/operations?onglet=rebut`)
}
