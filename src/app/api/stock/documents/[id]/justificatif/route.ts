import { NextRequest, NextResponse } from "next/server"
import { createSchemaClient, createAdminClient } from "@/lib/supabase/admin"
import { getCompanySchema } from "@/lib/company"
import { errorResponse, requireSchemaAccess } from "@/lib/access"
import { stockEngine } from "@/lib/stock-engine"

// AR-12 / AR-15 : justificatif signé d'un document de stock (BL, bon de réception, bon de transfert, PV d'inventaire,
// bon de sortie interne, bons de retour, PV de rebut). Stocké dans un espace PRIVÉ (lien temporaire à la lecture),
// déposant et horodatage tracés, clôture documentaire. Aucun mouvement de stock.
const BUCKET = "stock-justificatifs"
const MAX = 15 * 1024 * 1024
const TYPES = ["application/pdf", "image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"]

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params
    const schema = await getCompanySchema()
    const access = await requireSchemaAccess(schema)
    const db = createSchemaClient(schema)
    // un corps trop volumineux (au-delà de la limite de la plateforme) ne se lit pas : même message clair que la limite
    if (Number(req.headers.get("content-length") ?? 0) > MAX + 64 * 1024) return NextResponse.json({ error: "Fichier trop volumineux (15 Mo au plus)" }, { status: 400 })
    const form = await req.formData().catch(() => null)
    if (!form) return NextResponse.json({ error: "Fichier illisible ou trop volumineux (15 Mo au plus)" }, { status: 400 })
    const file = form.get("file")
    if (!(file instanceof File)) return NextResponse.json({ error: "Joignez le document signé (PDF, scan ou photo)" }, { status: 400 })
    if (file.size > MAX) return NextResponse.json({ error: "Fichier trop volumineux (15 Mo au plus)" }, { status: 400 })
    if (!TYPES.includes(file.type)) return NextResponse.json({ error: "Format accepté : PDF, JPEG, PNG, WEBP ou HEIC" }, { status: 400 })

    const { data: doc } = await db.from("stock_documents").select("id, doc_type, status").eq("id", id).maybeSingle()
    if (!doc) return NextResponse.json({ error: "Document introuvable" }, { status: 404 })
    if (doc.status !== "a_signer") return NextResponse.json({ error: "Ce document est déjà clôturé ou ne demande pas de justificatif" }, { status: 409 })

    const safe = file.name.replace(/[^\w.\-]+/g, "_").slice(-80)
    const path = `${schema}/${doc.doc_type}/${id}/${Date.now()}-${safe}`
    const storage = createAdminClient().storage.from(BUCKET)
    const { error: upErr } = await storage.upload(path, file, { contentType: file.type, upsert: false })
    if (upErr) return NextResponse.json({ error: upErr.message }, { status: 400 })

    const r = await stockEngine(db, "justificatif_ajouter", { p_doc: id, p_path: path, p_name: file.name, p_user: access.userId })
    if (!r.ok) { await storage.remove([path]); return r.response }
    return NextResponse.json({ ok: true })
  } catch (err) {
    return errorResponse(err)
  }
}

/** Lien temporaire (5 minutes) vers le justificatif. */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params
    const schema = await getCompanySchema()
    await requireSchemaAccess(schema)
    const { data: doc } = await createSchemaClient(schema).from("stock_documents").select("proof_path").eq("id", id).maybeSingle()
    if (!doc?.proof_path) return NextResponse.json({ error: "Aucun justificatif" }, { status: 404 })
    const { data, error } = await createAdminClient().storage.from(BUCKET).createSignedUrl(doc.proof_path, 300)
    if (error || !data) return NextResponse.json({ error: error?.message ?? "Lien indisponible" }, { status: 400 })
    return NextResponse.redirect(data.signedUrl)
  } catch (err) {
    return errorResponse(err)
  }
}
