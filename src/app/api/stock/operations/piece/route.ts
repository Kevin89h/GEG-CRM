import { NextRequest, NextResponse } from "next/server"
import { createAdminClient, createSchemaClient } from "@/lib/supabase/admin"
import { getCompanySchema } from "@/lib/company"
import { errorResponse, requirePermission, requireSchemaAccess } from "@/lib/access"

// Photo or report attached to a scrap report BEFORE its validation (AR-5: the database refuses a scrap without one).
// Private storage; the draft then keeps the path, the original name and the author.
const BUCKET = "stock-justificatifs"
const TYPES = ["application/pdf", "image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"]
const refuse = (error: string, status = 400) => NextResponse.json({ error }, { status })

export async function POST(req: NextRequest) {
  try {
    const schema = await getCompanySchema()
    const access = await requireSchemaAccess(schema)
    await requirePermission("stock.retour_saisir", schema)
    const file = (await req.formData().catch(() => null))?.get("file")
    if (!(file instanceof File) || !file.size) return refuse("Choisissez un fichier")
    if (file.size > 15 * 1024 * 1024) return refuse("Fichier trop volumineux (15 Mo au plus)")
    if (!TYPES.includes(file.type)) return refuse("Format accepté : PDF, JPEG, PNG, WEBP ou HEIC")
    const path = `${schema}/PVR-constats/${access.userId}/${Date.now()}-${file.name.replace(/[^\w.\-]+/g, "_").slice(-80)}`
    const { error } = await createAdminClient().storage.from(BUCKET).upload(path, file, { contentType: file.type, upsert: false })
    return error ? refuse(error.message) : NextResponse.json({ path, name: file.name })
  } catch (err) {
    return errorResponse(err)
  }
}

/** ?rebut=<id>&n=<index> — temporary link (5 minutes) to an attached file of a scrap report. */
export async function GET(req: NextRequest) {
  try {
    const schema = await getCompanySchema()
    await requirePermission("stock.voir", schema)
    const id = req.nextUrl.searchParams.get("rebut") ?? "", n = Number(req.nextUrl.searchParams.get("n") ?? 0)
    if (!/^[0-9a-f-]{36}$/i.test(id)) return refuse("Pièce introuvable", 404)
    const { data } = await createSchemaClient(schema).from("stock_scraps").select("attachments").eq("id", id).maybeSingle()
    const path = ((data?.attachments ?? []) as { path?: string }[])[n]?.path
    if (!path?.startsWith(`${schema}/`)) return refuse("Pièce introuvable", 404)
    const { data: link, error } = await createAdminClient().storage.from(BUCKET).createSignedUrl(path, 300)
    return error || !link ? refuse(error?.message ?? "Lien indisponible") : NextResponse.redirect(link.signedUrl)
  } catch (err) {
    return errorResponse(err)
  }
}
