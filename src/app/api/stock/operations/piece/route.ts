import { NextRequest, NextResponse } from "next/server"
import { createAdminClient, createSchemaClient } from "@/lib/supabase/admin"
import { getCompanySchema } from "@/lib/company"
import { errorResponse, requirePermission, requireSchemaAccess } from "@/lib/access"

// File attached to a scrap report (AR-5) or to an exceptional move (GEG 29/12/2026) BEFORE its validation: the database
// refuses to validate either of them without one.
// Private storage; the draft then keeps the path, the original name and the author.
const BUCKET = "stock-justificatifs"
const TYPES = ["application/pdf", "image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"]
const refuse = (error: string, status = 400) => NextResponse.json({ error }, { status })

export async function POST(req: NextRequest) {
  try {
    const schema = await getCompanySchema()
    const access = await requireSchemaAccess(schema)
    const form = await req.formData().catch(() => null), exceptional = form?.get("kind") === "exceptionnel"
    await requirePermission(exceptional ? "stock.mouvement_manuel" : "stock.retour_saisir", schema)
    const file = form?.get("file")
    if (!(file instanceof File) || !file.size) return refuse("Choisissez un fichier")
    if (file.size > 15 * 1024 * 1024) return refuse("Fichier trop volumineux (15 Mo au plus)")
    if (!TYPES.includes(file.type)) return refuse("Format accepté : PDF, JPEG, PNG, WEBP ou HEIC")
    const path = `${schema}/${exceptional ? "MEX-justificatifs" : "PVR-constats"}/${access.userId}/${Date.now()}-${file.name.replace(/[^\w.\-]+/g, "_").slice(-80)}`
    const { error } = await createAdminClient().storage.from(BUCKET).upload(path, file, { contentType: file.type, upsert: false })
    return error ? refuse(error.message) : NextResponse.json({ path, name: file.name })
  } catch (err) {
    return errorResponse(err)
  }
}

/** ?rebut=<id>&n=<index> or ?exceptionnel=<id>&n=<index> — temporary link (5 minutes) to an attached file. */
export async function GET(req: NextRequest) {
  try {
    const schema = await getCompanySchema()
    await requireSchemaAccess(schema)
    await requirePermission("stock.voir", schema)
    const other = req.nextUrl.searchParams.get("exceptionnel")
    // the proof of an exceptional move may be a supplier's document with prices (AR-16)
    if (other) await requirePermission(["produits.prix_achat", "stock.mouvement_manuel", "stock.retour_valider"], schema)
    const id = other ?? req.nextUrl.searchParams.get("rebut") ?? "", n = Number(req.nextUrl.searchParams.get("n") ?? 0)
    if (!/^[0-9a-f-]{36}$/i.test(id)) return refuse("Pièce introuvable", 404)
    const { data } = await createSchemaClient(schema).from(other ? "stock_exceptional_moves" : "stock_scraps").select("attachments").eq("id", id).maybeSingle()
    const path = ((data?.attachments ?? []) as { path?: string }[])[n]?.path
    if (!path?.startsWith(`${schema}/`)) return refuse("Pièce introuvable", 404)
    const { data: link, error } = await createAdminClient().storage.from(BUCKET).createSignedUrl(path, 300)
    return error || !link ? refuse(error?.message ?? "Lien indisponible") : NextResponse.redirect(link.signedUrl)
  } catch (err) {
    return errorResponse(err)
  }
}
