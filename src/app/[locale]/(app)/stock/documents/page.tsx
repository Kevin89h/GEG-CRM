import { createCompanyClient } from "@/lib/company"
import { fetchAll, fetchByIds } from "@/lib/fetch-all"
import DocumentsClient, { type Doc } from "./DocumentsClient"

// AR-12 / AR-15: register of the stock documents, from the first one, with one common cycle: validated in the CRM →
// "à signer" → signed copy deposited (private storage) → closed. Daily reminders from the next day (cron).
const LABELS: Record<string, string> = {
  BC: "Bon de commande", BL: "Bon de livraison", BR: "Bon de réception", BT: "Bon de transfert", INV: "PV d'inventaire",
  BSI: "Bon de sortie interne", BRC: "Bon de retour client", BRF: "Bon de retour fournisseur", PVR: "PV de rebut", MEX: "Bon de mouvement exceptionnel",
}
const TAB: Record<string, string> = { BT: "transferts", BSI: "consommations", BRC: "retours_client", BRF: "retours_fournisseur", PVR: "rebut", MEX: "exceptionnels" }
type Row = { id: string; doc_type: string; source_id: string; number: string | null; status: string; responsible_user: string | null; validated_at: string; proof_expected_from: string | null; proof_name: string | null; proof_uploaded_by: string | null; proof_uploaded_at: string | null }

export default async function DocumentsPage({ params, searchParams }: { params: Promise<{ locale: string }>; searchParams: Promise<{ doc?: string }> }) {
  const [{ locale }, { doc }] = await Promise.all([params, searchParams])
  const { db } = await createCompanyClient()
  const [rows, { data: profiles }] = await Promise.all([
    fetchAll<Row>(() => db.from("stock_documents").select("id, doc_type, source_id, number, status, responsible_user, validated_at, proof_expected_from, proof_name, proof_uploaded_by, proof_uploaded_at").order("validated_at", { ascending: false }).order("id")),
    db.schema("public").from("profiles").select("id, full_name, email"),
  ])
  const receptions = await fetchByIds<{ id: string; order_id: string }>(rows.filter(r => r.doc_type === "BR").map(r => r.source_id), p => db.from("purchase_receptions").select("id, order_id").in("id", p).order("id"))
  const adjusted = new Set((await fetchAll<{ id: string }>(() => db.from("inventory_sessions").select("id").eq("kind", "ajustement").order("id"))).map(s => s.id))
  const who = new Map(((profiles ?? []) as { id: string; full_name: string | null; email: string | null }[]).map(p => [p.id, p.full_name || (p.email ?? "").split("@")[0]]))
  const order = new Map(receptions.map(r => [r.id, r.order_id]))
  const link = (t: string, id: string) => t === "BC" ? `/${locale}/achats/${id}` : t === "BL" ? `/${locale}/ventes/bons-livraison/${id}` : t === "BR" ? (order.get(id) ? `/${locale}/achats/${order.get(id)}?onglet=receptions` : null)
    : t === "INV" ? `/${locale}/stock/inventaire?session=${id}` : TAB[t] ? `/${locale}/stock/operations?onglet=${TAB[t]}&piece=${id}` : null
  const now = new Date().getTime()   // server page rendered at each request
  const docs: Doc[] = rows.map(d => {
    const from = d.proof_expected_from ? new Date(d.proof_expected_from).getTime() : NaN, open = d.status === "a_signer"
    return {
      id: d.id, type: d.doc_type, typeLabel: adjusted.has(d.source_id) ? "PV d'ajustement" : LABELS[d.doc_type] ?? d.doc_type, number: d.number, open, responsible: d.responsible_user ? who.get(d.responsible_user) ?? null : null, validatedAt: d.validated_at,
      proofName: d.proof_name, proofBy: d.proof_uploaded_by ? who.get(d.proof_uploaded_by) ?? null : null, proofAt: d.proof_uploaded_at,
      lateDays: open && now - from > 86_400_000 ? Math.floor((now - from) / 86_400_000) : 0,
      state: d.status === "sans_signature" ? "Signature non requise" : !open ? "Clôturé" : !(from <= now) ? "En attente de réception" : now - from > 86_400_000 ? "Signature en retard" : "À signer",
      link: link(d.doc_type, d.source_id),
    }
  })
  return <DocumentsClient docs={docs} focus={doc ?? null} />
}
