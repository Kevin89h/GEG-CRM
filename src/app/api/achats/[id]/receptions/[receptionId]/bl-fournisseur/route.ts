import { NextRequest, NextResponse } from "next/server"
import { createAdminClient, createSchemaClient } from "@/lib/supabase/admin"
import { getCompanySchema } from "@/lib/company"
import { errorResponse, requirePermission, requireSchemaAccess } from "@/lib/access"
import { logEvent, refuse } from "@/lib/purchase-server"

// Original delivery note of the SUPPLIER, attached to one of our receptions (AR-15). Different from our own signed
// reception note, which is deposited in the document register. Private storage, no stock movement.
type Params = { params: Promise<{ id: string; receptionId: string }> }
const BUCKET = "stock-justificatifs"
const MAX = 15 * 1024 * 1024
const TYPES = ["application/pdf", "image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"]

export async function POST(req: NextRequest, { params }: Params) {
  try {
    const { id, receptionId } = await params
    const schema = await getCompanySchema()
    const access = await requireSchemaAccess(schema)
    await requirePermission("achats.receptionner", schema)
    const db = createSchemaClient(schema)
    const form = await req.formData().catch(() => null)
    const file = form?.get("file")
    if (!(file instanceof File) || !file.size) return refuse("Joignez le bon de livraison du fournisseur (PDF, scan ou photo)", 400)
    if (file.size > MAX) return refuse("Fichier trop volumineux (15 Mo au plus)", 400)
    if (!TYPES.includes(file.type)) return refuse("Format accepté : PDF, JPEG, PNG, WEBP ou HEIC", 400)
    const { data: rec } = await db.from("purchase_receptions").select("id").eq("id", receptionId).eq("order_id", id).maybeSingle()
    if (!rec) return refuse("Bon de réception introuvable", 404)
    const path = `${schema}/BL-FOURNISSEUR/${receptionId}/${Date.now()}-${file.name.replace(/[^\w.\-]+/g, "_").slice(-80)}`
    const { error } = await createAdminClient().storage.from(BUCKET).upload(path, file, { contentType: file.type, upsert: false })
    if (error) return refuse(error.message, 400)
    const failed = await logEvent(db, id, "supplier_bl_file", { reception_id: receptionId, path, name: file.name }, access.userId)
    return failed ? refuse(failed, 400) : NextResponse.json({ ok: true })
  } catch (err) {
    return errorResponse(err)
  }
}

/** Temporary link (5 minutes) to the last file deposited. */
export async function GET(_req: NextRequest, { params }: Params) {
  try {
    const { id, receptionId } = await params
    const schema = await getCompanySchema()
    await requireSchemaAccess(schema)
    // a supplier's delivery note may show prices: same right as the purchase prices, or the people who receive
    await requirePermission(["produits.prix_achat", "achats.receptionner"], schema)
    const { data } = await createSchemaClient(schema).from("purchase_order_events").select("payload").eq("order_id", id).eq("event_type", "supplier_bl_file")
      .eq("payload->>reception_id", receptionId).order("created_at", { ascending: false }).limit(1)
    const path = (data?.[0]?.payload as { path?: string } | undefined)?.path
    if (!path) return refuse("Aucun bon de livraison fournisseur joint", 404)
    const { data: link, error } = await createAdminClient().storage.from(BUCKET).createSignedUrl(path, 300)
    if (error || !link) return refuse(error?.message ?? "Lien indisponible", 400)
    return NextResponse.redirect(link.signedUrl)
  } catch (err) {
    return errorResponse(err)
  }
}
