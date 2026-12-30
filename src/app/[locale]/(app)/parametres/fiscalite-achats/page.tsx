import { createCompanyClient, getCompanyName } from "@/lib/company"
import { getAccess } from "@/lib/access"
import { isAdminRole } from "@/lib/roles"
import FiscaliteClient, { type TaxRow } from "./FiscaliteClient"

// Purchase tax rates confirmed by the accountant (GEG 29/12/2026). Empty until they are recorded: none is supposed.
export default async function FiscaliteAchatsPage() {
  const { db, schema } = await createCompanyClient()
  const [{ data }, { data: profiles }, company] = await Promise.all([
    db.from("purchase_tax_params").select("*").order("is_active", { ascending: false }).order("created_at", { ascending: false }),
    db.schema("public").from("profiles").select("id, full_name, email"), getCompanyName(schema),
  ])
  const who = new Map(((profiles ?? []) as { id: string; full_name: string | null; email: string | null }[]).map(p => [p.id, p.full_name || (p.email ?? "").split("@")[0]]))
  const rows: TaxRow[] = (data ?? []).map(r => ({ id: r.id, label: r.label, nature: r.nature, rate: Number(r.rate), inCost: r.in_stock_cost, confirmedBy: r.confirmed_by, confirmedOn: r.confirmed_on, source: r.source, active: r.is_active, by: who.get(r.created_by) ?? "—" }))
  return <FiscaliteClient rows={rows} company={company} editable={isAdminRole((await getAccess())?.role)} />
}
