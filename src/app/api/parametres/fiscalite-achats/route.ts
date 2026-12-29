import { NextRequest, NextResponse } from "next/server"
import { createSchemaClient } from "@/lib/supabase/admin"
import { getCompanySchema } from "@/lib/company"
import { AccessError, errorResponse, requirePermission, requireSchemaAccess } from "@/lib/access"
import { isAdminRole } from "@/lib/roles"

// Purchase tax rates confirmed by the accountant: Admin and Super admin only (GEG 29/12/2026, also enforced by the database). A recorded rate is never changed: it is closed
// and another one is recorded (also enforced by the database), so past orders keep the rate they were validated with.
const refuse = (error: string, status = 400) => NextResponse.json({ error }, { status })
async function open() {
  const schema = await getCompanySchema()
  const access = await requireSchemaAccess(schema)
  await requirePermission("parametres.gerer", schema)
  if (!isAdminRole(access.role)) throw new AccessError(403, "Seul un Admin ou un Super admin peut enregistrer ou retirer un taux")
  return { db: createSchemaClient(schema), user: access.userId }
}

export async function POST(req: NextRequest) {
  try {
    const { db, user } = await open()
    const b = await req.json() as Record<string, unknown>
    const t = (k: string) => String(b[k] ?? "").trim().slice(0, 300)
    const rate = Number(t("rate").replace(",", "."))
    if (!t("label") || !t("confirmed_by") || !t("source") || !/^\d{4}-\d{2}-\d{2}$/.test(t("confirmed_on"))) return refuse("Libellé, personne qui confirme, date et document de référence sont obligatoires")
    if (!["recuperable", "non_recuperable"].includes(t("nature"))) return refuse("Choisissez la nature de la TVA")
    if (!(rate > 0 && rate <= 100)) return refuse("Taux invalide")
    if (t("nature") === "non_recuperable" && !["oui", "non"].includes(t("in_stock_cost"))) return refuse("Indiquez si cette TVA entre dans le coût du stock")
    const { error } = await db.from("purchase_tax_params").insert([{ label: t("label"), nature: t("nature"), rate, in_stock_cost: t("in_stock_cost") === "oui", confirmed_by: t("confirmed_by"), confirmed_on: t("confirmed_on"), source: t("source"), created_by: user }])
    return error ? refuse(error.message) : NextResponse.json({ ok: true })
  } catch (err) {
    return errorResponse(err)
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const { db, user } = await open()
    const { id } = await req.json()
    const { data, error } = await db.from("purchase_tax_params").update({ is_active: false, closed_by: user, closed_at: new Date().toISOString() }).eq("id", id).eq("is_active", true).select("id")
    if (error) return refuse(error.message)
    return data?.length ? NextResponse.json({ ok: true }) : refuse("Ce taux n'est déjà plus proposé", 409)
  } catch (err) {
    return errorResponse(err)
  }
}
