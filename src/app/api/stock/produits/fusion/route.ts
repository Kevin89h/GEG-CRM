import { NextRequest, NextResponse } from "next/server"
import { createSchemaClient } from "@/lib/supabase/admin"
import { getSchemaFromRequest } from "@/lib/company"
import { errorResponse, requirePermission, requireSchemaAccess } from "@/lib/access"
import { stockEngine } from "@/lib/stock-engine"

// Merging two sheets of the same product and packaging, in the ACTIVE company only: Admin and Super admin ("catalogue.fusion", checked
// again by the database). { keep, drop, preview: true } only reads; the real call sends back the fingerprint of the summary that was
// read, so that nothing is merged on figures that changed in between. One transaction: everything is written, or nothing.
export async function POST(req: NextRequest) {
  try {
    const schema = await getSchemaFromRequest(req)
    await requireSchemaAccess(schema)
    const access = await requirePermission("catalogue.fusion", schema)
    const b = await req.json(), id = (v: unknown) => (typeof v === "string" && /^[0-9a-f-]{36}$/i.test(v) ? v : null)
    const r = await stockEngine(createSchemaClient(schema), "fiches_fusionner", {
      p_keep: id(b.keep), p_drop: id(b.drop), p_user: access.userId, p_reason: String(b.reason ?? ""), p_confirm: b.confirm === true, p_empreinte: b.empreinte ?? null, p_preview: b.preview === true,
    })
    return r.ok ? NextResponse.json(r.data) : r.response
  } catch (err) {
    return errorResponse(err)
  }
}
