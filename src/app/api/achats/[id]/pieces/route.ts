import { NextRequest, NextResponse } from "next/server"
import { createAdminClient, createSchemaClient } from "@/lib/supabase/admin"
import { getCompanySchema } from "@/lib/company"
import { errorResponse, requirePermission, requireSchemaAccess } from "@/lib/access"
import { logEvent, refuse } from "@/lib/purchase-server"

// Attached files of a purchase order (supplier's quotation, supplier's invoice, contract...): private storage, trace of
// the author and date in the history of the order. They may show prices: opened with the purchase price permission only.
type Params = { params: Promise<{ id: string }> }
const BUCKET = "stock-justificatifs"
const TYPES = ["application/pdf", "image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"]

export async function POST(req: NextRequest, { params }: Params) {
  try {
    const { id } = await params
    const schema = await getCompanySchema()
    const access = await requireSchemaAccess(schema)
    await requirePermission("achats.modifier", schema)
    const db = createSchemaClient(schema)
    const file = (await req.formData().catch(() => null))?.get("file")
    if (!(file instanceof File) || !file.size) return refuse("Choisissez un fichier", 400)
    if (file.size > 15 * 1024 * 1024) return refuse("Fichier trop volumineux (15 Mo au plus)", 400)
    if (!TYPES.includes(file.type)) return refuse("Format accepté : PDF, JPEG, PNG, WEBP ou HEIC", 400)
    const { data: order } = await db.from("purchase_orders").select("id").eq("id", id).maybeSingle()
    if (!order) return refuse("Commande introuvable", 404)
    const path = `${schema}/BC/${id}/${Date.now()}-${file.name.replace(/[^\w.\-]+/g, "_").slice(-80)}`
    const { error } = await createAdminClient().storage.from(BUCKET).upload(path, file, { contentType: file.type, upsert: false })
    if (error) return refuse(error.message, 400)
    const failed = await logEvent(db, id, "attachment", { path, name: file.name }, access.userId)
    return failed ? refuse(failed, 400) : NextResponse.json({ ok: true })
  } catch (err) {
    return errorResponse(err)
  }
}

/** ?piece=<event id>, or ?ancien=<name> for a file stored before the private storage — temporary link (5 minutes). */
export async function GET(req: NextRequest, { params }: Params) {
  try {
    const { id } = await params
    const schema = await getCompanySchema()
    await requireSchemaAccess(schema)
    await requirePermission("produits.prix_achat", schema)
    const old = req.nextUrl.searchParams.get("ancien")
    if (old) {
      const { data: order } = await createSchemaClient(schema).from("purchase_orders").select("id").eq("id", id).maybeSingle()
      if (!order || /[\\/]/.test(old)) return refuse("Pièce introuvable", 404)
      const { data: l, error: e } = await createAdminClient().storage.from("documents").createSignedUrl(`achats/${id}/${old}`, 300)
      return e || !l ? refuse("Pièce introuvable", 404) : NextResponse.redirect(l.signedUrl)
    }
    const piece = req.nextUrl.searchParams.get("piece") ?? ""
    const { data } = await createSchemaClient(schema).from("purchase_order_events").select("payload").eq("order_id", id).eq("event_type", "attachment").eq("id", piece).maybeSingle()
    const path = (data?.payload as { path?: string } | undefined)?.path
    if (!path) return refuse("Pièce introuvable", 404)
    const { data: link, error } = await createAdminClient().storage.from(BUCKET).createSignedUrl(path, 300)
    if (error || !link) return refuse(error?.message ?? "Lien indisponible", 400)
    return NextResponse.redirect(link.signedUrl)
  } catch (err) {
    return errorResponse(err)
  }
}
