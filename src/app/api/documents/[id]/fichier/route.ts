import { NextRequest, NextResponse } from "next/server"
import { createAdminClient, createSchemaClient } from "@/lib/supabase/admin"
import { getCompanySchema } from "@/lib/company"
import { errorResponse, requirePermission, requireSchemaAccess } from "@/lib/access"
import { visibleDocuments } from "@/lib/document-visibility"

// Opens a file of the document library. The storage is private since 29/12/2026: the address kept in the database no longer
// opens by itself, the company, the permission and the visibility are checked here, then a link valid 5 minutes is given.
const refuse = (error: string, status: number) => NextResponse.json({ error }, { status })
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params
    const schema = await getCompanySchema()
    const access = await requireSchemaAccess(schema)
    await requirePermission("documents.voir", schema)
    if (!/^[0-9a-f-]{36}$/i.test(id)) return refuse("Document introuvable", 404)
    const { data: doc } = await createSchemaClient(schema).from("documents").select("file_url, file_name, visibility").eq("id", id).maybeSingle()
    if (!doc || !visibleDocuments(access.role).includes(doc.visibility ?? "all")) return refuse("Document introuvable", 404)
    const path = decodeURIComponent(String(doc.file_url ?? "").split("/documents/")[1] ?? "")
    // a purchase file is opened from its order only, with the purchase price permission
    if (!path || path.startsWith("achats/")) return refuse("Fichier introuvable", 404)
    const { data, error } = await createAdminClient().storage.from("documents").createSignedUrl(path, 300, req.nextUrl.searchParams.has("telecharger") ? { download: doc.file_name ?? true } : undefined)
    return error || !data ? refuse("Fichier introuvable", 404) : NextResponse.redirect(data.signedUrl)
  } catch (err) {
    return errorResponse(err)
  }
}
