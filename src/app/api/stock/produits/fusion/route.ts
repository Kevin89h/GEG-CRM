import { NextRequest, NextResponse } from "next/server"
import { createSchemaClient } from "@/lib/supabase/admin"
import { getSchemaFromRequest } from "@/lib/company"
import { errorResponse, requirePermission, requireSchemaAccess } from "@/lib/access"
import { stockEngine } from "@/lib/stock-engine"

// Merging two sheets of the same product and packaging, in the ACTIVE company only: Admin and Super admin ("catalogue.fusion", checked
// again by the database). Two different people (GEG 31/12/2026), a rule held by the database:
// { keep, drop, preview: true } only reads; { keep, drop, demande: true, … } asks; { demande_id, decision, … } validates, refuses or cancels.
// The fingerprint of the summary that was read comes back, so that nothing is decided on figures that changed in between.
export async function POST(req: NextRequest) {
  try {
    const schema = await getSchemaFromRequest(req)
    await requireSchemaAccess(schema)
    const access = await requirePermission("catalogue.fusion", schema)
    const b = await req.json(), id = (v: unknown) => (typeof v === "string" && /^[0-9a-f-]{36}$/i.test(v) ? v : null)
    const db = createSchemaClient(schema), user = { p_user: access.userId }, seal = { p_confirm: b.confirm === true, p_empreinte: b.empreinte ?? null }
    const r = b.decision ? await stockEngine(db, "fusion_decider", { p_id: id(b.demande_id), ...user, p_decision: String(b.decision), p_note: String(b.note ?? ""), ...seal })
      : b.demande === true ? await stockEngine(db, "fusion_demander", { p_keep: id(b.keep), p_drop: id(b.drop), ...user, p_reason: String(b.reason ?? ""), ...seal })
      : b.preview === true ? await stockEngine(db, "fiches_fusionner", { p_keep: id(b.keep), p_drop: id(b.drop), ...user, p_reason: null, p_confirm: false, p_empreinte: null, p_preview: true }) : null
    if (!r) return NextResponse.json({ error: "Action inconnue" }, { status: 400 })
    return r.ok ? NextResponse.json(r.data) : r.response
  } catch (err) {
    return errorResponse(err)
  }
}
