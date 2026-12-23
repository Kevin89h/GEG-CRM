import { createCompanyClient, getCompanyName } from "@/lib/company"
import { createAdminClient } from "@/lib/supabase/admin"
import { hasPermission } from "@/lib/access"
import { loadRegistry } from "@/lib/stock-registry"
import MouvementsClient from "./MouvementsClient"

// Register of the moves of the active company, from the first to the last one: filters and export work on all of it.
export default async function MouvementsPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params
  const { db, schema } = await createCompanyClient()
  const seeValue = await hasPermission("stock.valeur")
  const [rows, name, { data: company }] = await Promise.all([
    loadRegistry(db, { locale, seeValue }), getCompanyName(schema), createAdminClient().from("companies").select("currency").eq("schema_name", schema).maybeSingle(),
  ])
  return <MouvementsClient locale={locale} rows={rows} company={name} currency={(company?.currency as string) ?? "GNF"} seeValue={seeValue} />
}
