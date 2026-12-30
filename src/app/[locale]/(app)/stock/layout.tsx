import StockNav from "@/components/stock/StockNav"

// Navigation and "Nouvelle opération" menu shared by every stock screen (recette parcours 1, REC-051 / REC-055)
export default async function StockLayout({ children, params }: { children: React.ReactNode; params: Promise<{ locale: string }> }) {
  const { locale } = await params
  return <div className="space-y-5"><StockNav locale={locale} />{children}</div>
}
