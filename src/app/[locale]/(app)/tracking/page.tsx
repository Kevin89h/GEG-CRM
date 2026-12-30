import { createClient as createAdminClient } from "@supabase/supabase-js"
import { hasPermission } from "@/lib/access"
import { getCompanySchema } from "@/lib/company"
import TrackingClient from './TrackingClient'

export default async function TrackingPage() {
  const schema = await getCompanySchema()

  const admin = createAdminClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!
  )
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db = (admin as any).schema(schema) as typeof admin

  // AR-16 (GEG 29/12/2026): supplier invoices carry purchase amounts, only their readers receive them
  const seeInvoices = await hasPermission("factures_fournisseurs.voir")
  const [{ data: shipments, error }, { data: invoices }] = await Promise.all([
    db.from('shipments').select('*').order('created_at', { ascending: false }),
    seeInvoices ? db.from('supplier_invoices').select('id, number, supplier_name, total_ttc, currency, status').order('created_at', { ascending: false }) : Promise.resolve({ data: [] }),
  ])

  if (error) console.error('Tracking fetch error:', error.message)

  return <TrackingClient shipments={shipments ?? []} supplierInvoices={invoices ?? []} schema={schema} />
}
