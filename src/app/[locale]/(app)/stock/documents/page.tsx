import { createCompanyClient } from "@/lib/company"
import DocumentsClient, { type Doc } from "./DocumentsClient"

// AR-12 / AR-15 (décisions GEG du 03/12/2026) : registre des 9 documents de stock (BC, BL, BR, BT, PV d'inventaire,
// bon de sortie interne, retours client / fournisseur, PV de rebut) avec un cycle commun : validé dans le CRM →
// « à signer » → justificatif signé déposé (espace privé) → clôturé. Relances quotidiennes dès J+1 (cron).
// Tous les documents en attente de justificatif sont chargés (aucune limite) ; les clôturés : les 300 plus récents.
const LABELS: Record<string, string> = {
  BC: "Bon de commande", BL: "Bon de livraison", BR: "Bon de réception", BT: "Bon de transfert", INV: "PV d'inventaire",
  BSI: "Bon de sortie interne", BRC: "Retour client", BRF: "Retour fournisseur", PVR: "PV de rebut",
}

export default async function DocumentsPage({ searchParams }: { searchParams: Promise<{ doc?: string }> }) {
  const { doc } = await searchParams
  const { db } = await createCompanyClient()
  const cols = "id, doc_type, source_id, number, status, responsible_user, validated_at, proof_expected_from, proof_name, proof_uploaded_by, proof_uploaded_at, last_reminder_at"
  const [{ data: pending }, { data: closed }, { data: profiles }, { data: receptions }] = await Promise.all([
    db.from("stock_documents").select(cols).eq("status", "a_signer").order("proof_expected_from", { ascending: true }),
    db.from("stock_documents").select(cols).neq("status", "a_signer").order("validated_at", { ascending: false }).limit(300),
    db.schema("public").from("profiles").select("id, full_name, email"),
    db.from("purchase_receptions").select("id, order_id"),
  ])
  const who = new Map(((profiles ?? []) as { id: string; full_name: string | null; email: string | null }[]).map(p => [p.id, p.full_name || p.email || ""]))
  const recOrder = new Map(((receptions ?? []) as { id: string; order_id: string }[]).map(r => [r.id, r.order_id]))
  const link = (t: string, id: string): string | null => ({
    BC: `achats/${id}`, BL: `ventes/bons-livraison/${id}`, BR: recOrder.get(id) ? `achats/${recOrder.get(id)}` : null, INV: `stock/inventaire?session=${id}`,
    BT: "stock/operations?onglet=transferts", BSI: "stock/operations?onglet=consommations", BRC: "stock/operations?onglet=retours_client",
    BRF: "stock/operations?onglet=retours_fournisseur", PVR: "stock/operations?onglet=rebut",
  } as Record<string, string | null>)[t] ?? null

  const now = new Date().getTime()   // page serveur rendue à chaque requête
  const docs: Doc[] = ([...(pending ?? []), ...(closed ?? [])] as Record<string, unknown>[]).map(d => {
    const from = d.proof_expected_from ? new Date(d.proof_expected_from as string).getTime() : null
    return {
      id: d.id as string, type: d.doc_type as string, typeLabel: LABELS[d.doc_type as string] ?? (d.doc_type as string), number: (d.number as string | null) ?? null,
      status: d.status as string, responsible: d.responsible_user ? who.get(d.responsible_user as string) ?? "" : "",
      validatedAt: d.validated_at as string, proofName: (d.proof_name as string | null) ?? null,
      proofBy: d.proof_uploaded_by ? who.get(d.proof_uploaded_by as string) ?? "" : null, proofAt: (d.proof_uploaded_at as string | null) ?? null,
      lateDays: d.status === "a_signer" && from != null && Number.isFinite(from) && now - from > 86_400_000 ? Math.floor((now - from) / 86_400_000) : 0,
      waiting: d.status === "a_signer" && (from == null || !Number.isFinite(from) || from > now),   // transfert pas encore reçu
      link: link(d.doc_type as string, d.source_id as string),
    }
  })
  return <DocumentsClient docs={docs} focus={doc ?? null} labels={LABELS} />
}
