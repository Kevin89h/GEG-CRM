import { purchaseLists } from "@/lib/purchase-pick"
import NouvelAchatClient from "./NouvelAchatClient"

export default async function NouvelAchatPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params
  return <NouvelAchatClient locale={locale} {...await purchaseLists()} />
}
