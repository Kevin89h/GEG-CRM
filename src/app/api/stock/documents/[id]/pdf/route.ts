import { NextRequest, NextResponse } from "next/server"
import { createSchemaClient } from "@/lib/supabase/admin"
import { createClient } from "@/lib/supabase/server"
import { getCompanySchema } from "@/lib/company"
import { errorResponse, requireSchemaAccess } from "@/lib/access"
import { depotLabel } from "@/lib/depots"
import { renderStockDocPdf, type StockDocPdf } from "@/lib/pdf/renderStockDocPdf"

export const maxDuration = 60
export const runtime = "nodejs"

// GET — printable copy of a registered stock document (AR-15), to be signed then uploaded as proof (AR-12).
// Quantities only, never a value (AR-16). The BL keeps its own customer template.
type Row = Record<string, unknown>
const d = (v: unknown) => (v ? new Date(String(v)).toLocaleDateString("fr-FR", { timeZone: "Africa/Conakry" }) : "")
const q = (v: unknown) => (v == null || v === "" ? "" : Number(v).toLocaleString("fr-FR", { maximumFractionDigits: 3 }).replace(/[\u00a0\u202f]/g, " "))   // the PDF font has no thin space

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params
    const schema = await getCompanySchema()
    await requireSchemaAccess(schema)
    const db = createSchemaClient(schema)
    const { data: doc } = await db.from("stock_documents").select("id, doc_type, source_id, number").eq("id", id).maybeSingle()
    if (!doc) return NextResponse.json({ error: "Document introuvable" }, { status: 404 })
    if (doc.doc_type === "BL") return NextResponse.redirect(new URL(`/api/bons-livraison/${doc.source_id}/pdf`, _req.url))
    if (doc.doc_type === "BC") return NextResponse.json({ error: "Le bon de commande s'imprime depuis la commande fournisseur" }, { status: 404 })

    const pub = await createClient()
    const { data: company } = await pub.from("companies").select("id").eq("schema_name", schema).maybeSingle()
    const { data: docSettings } = company ? await pub.from("document_settings").select("*").eq("company_id", company.id).maybeSingle() : { data: null }
    const [{ data: whs }, { data: profiles }] = await Promise.all([
      db.from("warehouses").select("id, name, kind"),
      db.schema("public").from("profiles").select("id, full_name, email"),
    ])
    const wh = new Map(((whs ?? []) as Row[]).map(w => [w.id as string, depotLabel(w.name as string, w.kind as string)]))
    const who = new Map(((profiles ?? []) as Row[]).map(p => [p.id as string, (p.full_name || p.email || "") as string]))
    const names = async (ids: unknown[], full = false) => {
      const list = [...new Set(ids.filter(Boolean) as string[])]
      const { data } = list.length ? await db.from("products").select("id, name, product_code, reference, brand, packaging, packaging_other").in("id", list) : { data: [] }
      return new Map(((data ?? []) as Row[]).map(p => [p.id as string, `${p.product_code ?? p.reference ? `${p.product_code ?? p.reference} - ` : ""}${p.name}${full ? [p.brand, p.packaging === "Autre" ? p.packaging_other : p.packaging].filter(Boolean).map(x => `, ${x}`).join("") : ""}`]))
    }
    const src = doc.source_id as string
    let pdf: Omit<StockDocPdf, "number" | "docSettings"> | null = null

    if (doc.doc_type === "BT") {
      const { data: t } = await db.from("stock_transfers").select("*, stock_transfer_lines(product_id, quantity, qty_sent, qty_received, gap_reason, position)").eq("id", src).maybeSingle()
      if (t) {
        const lines = ((t.stock_transfer_lines ?? []) as Row[]).sort((a, b) => Number(a.position) - Number(b.position))
        const pn = await names(lines.map(l => l.product_id))
        pdf = {
          title: "Bon de transfert",
          meta: [{ label: "Départ", value: wh.get(t.from_warehouse_id) ?? "" }, { label: "Arrivée", value: wh.get(t.to_warehouse_id) ?? "" }, { label: "Expédié le", value: d(t.sent_at) },
            { label: "Expédié par", value: who.get(t.sent_by) ?? "" }, { label: "Reçu le", value: d(t.received_at) }, { label: "Reçu par", value: who.get(t.received_by) ?? "" }],
          columns: [{ label: "Produit" }, { label: "Prévu", width: 55, align: "right" }, { label: "Expédié", width: 55, align: "right" }, { label: "Reçu", width: 55, align: "right" }, { label: "Motif d'écart", width: 130 }],
          rows: lines.map(l => [pn.get(l.product_id as string) ?? "", q(l.quantity), q(l.qty_sent), q(l.qty_received), String(l.gap_reason ?? "")]),
          notes: [t.notes, t.gap_note ? `Écart validé par ${who.get(t.gap_validated_by) ?? ""} : ${t.gap_note}` : null].filter(Boolean).join("\n") || null,
          signatures: ["Expédié par (dépôt de départ)", "Transporteur", "Reçu par (dépôt d'arrivée)"],
        }
      }
    } else if (doc.doc_type === "INV") {
      const { data: sess } = await db.from("inventory_sessions").select("*").eq("id", src).maybeSingle()
      if (sess) {
        const { data: counts } = await db.from("inventory_counts").select("product_id, counted, recount, theoretical, justification").eq("session_id", src)
        const rows = (counts ?? []) as Row[]
        const pn = await names(rows.map(r => r.product_id), true)
        const blind = sess.status === "comptage", adj = sess.kind === "ajustement"
        pdf = {
          title: adj ? "PV d'ajustement de stock" : "PV d'inventaire",
          meta: [{ label: "Dépôt", value: wh.get(sess.warehouse_id) ?? "" }, { label: "Type", value: adj ? "Ajustement" : sess.kind === "mensuel" ? `Mensuel ${sess.period ?? ""}` : "Intermédiaire" },
            { label: "Périmètre", value: adj ? "Produits en écart" : sess.scope === "partiel" ? "Partiel" : "Complet" }, { label: adj ? "Proposé par" : "Ouvert par", value: who.get(sess.created_by) ?? "" },
            { label: "Validé par", value: who.get(sess.validated_by) ?? "" }, { label: "Validé le", value: d(sess.validated_at) }],
          columns: blind ? [{ label: "Produit" }, { label: "Compté", width: 70, align: "right" }]
            : [{ label: "Produit" }, { label: "Stock CRM", width: 55, align: "right" }, { label: adj ? "Constaté" : "Compté", width: 55, align: "right" }, { label: "Recompté", width: 55, align: "right" }, { label: "Écart", width: 45, align: "right" }, { label: "Justification", width: 120 }],
          rows: rows.map(r => {
            const name = pn.get(r.product_id as string) ?? ""
            if (blind) return [name, q(r.counted)]
            const fin = r.recount ?? r.counted, gap = fin == null || r.theoretical == null ? null : Number(fin) - Number(r.theoretical)
            return [name, q(r.theoretical), q(r.counted), q(r.recount), gap == null ? "" : `${gap > 0 ? "+" : ""}${q(gap)}`, String(r.justification ?? "")]
          }).sort((a, b) => a[0].localeCompare(b[0])),
          notes: (sess.notes as string | null) ?? null,
          signatures: adj ? ["Proposé par (Admin)", "Validé par (autre Admin)"] : ["Compté par", "Validé par (Admin, distinct du compteur)"],
        }
      }
    } else if (doc.doc_type === "BSI") {
      const { data: c } = await db.from("internal_consumptions").select("*, internal_consumption_lines(product_id, quantity)").eq("id", src).maybeSingle()
      if (c) {
        const lines = (c.internal_consumption_lines ?? []) as Row[]
        const pn = await names(lines.map(l => l.product_id))
        pdf = {
          title: "Bon de sortie interne", party: { label: "Bénéficiaire", name: `${c.beneficiary} (${c.beneficiary_type})` },
          meta: [{ label: "Dépôt", value: wh.get(c.warehouse_id) ?? "" }, { label: "Responsable", value: who.get(c.responsible_user) ?? "" }, { label: "Validé le", value: d(c.validated_at) }],
          columns: [{ label: "Produit" }, { label: "Quantité", width: 80, align: "right" }],
          rows: lines.map(l => [pn.get(l.product_id as string) ?? "", q(l.quantity)]),
          notes: `Motif : ${c.reason}`,
          signatures: ["Remis par (magasin)", "Reçu par (bénéficiaire)", "Responsable"],
        }
      }
    } else if (doc.doc_type === "BRC") {
      const { data: r } = await db.from("customer_returns").select("*, invoices!customer_returns_invoice_id_fkey(number, account_id), customer_return_lines(product_id, quantity, condition, notes)").eq("id", src).maybeSingle()
      if (r) {
        const lines = (r.customer_return_lines ?? []) as Row[]
        const pn = await names(lines.map(l => l.product_id))
        const inv = r.invoices as Row | null
        const { data: acc } = inv?.account_id ? await db.from("accounts").select("name").eq("id", inv.account_id).maybeSingle() : { data: null }
        pdf = {
          title: "Bon de retour client", party: { label: "Client", name: (acc?.name as string) ?? "" },
          meta: [{ label: "Facture", value: String(inv?.number ?? "") }, /* the warehouse is internal: never printed on a document handed to the customer (GEG 23/11 and 04/12) */ { label: "Validé le", value: d(r.validated_at) }],
          columns: [{ label: "Produit" }, { label: "Quantité", width: 60, align: "right" }, { label: "État", width: 110 }],
          rows: lines.map(l => [pn.get(l.product_id as string) ?? "", q(l.quantity), l.condition === "endommage" ? "Endommagé (isolé)" : "Bon état"]),
          notes: `Motif : ${r.reason}`,
          signatures: ["Client (remis par)", "Réceptionné par (magasin)", "Validé par (Admin)"],
        }
      }
    } else if (doc.doc_type === "BRF") {
      const { data: r } = await db.from("supplier_returns").select("*, purchase_orders(number, supplier_name), supplier_return_lines(product_id, quantity)").eq("id", src).maybeSingle()
      if (r) {
        const lines = (r.supplier_return_lines ?? []) as Row[]
        const pn = await names(lines.map(l => l.product_id))
        const po = r.purchase_orders as Row | null
        pdf = {
          title: "Bon de retour fournisseur", party: { label: "Fournisseur", name: String(po?.supplier_name ?? "") },
          meta: [{ label: "Commande", value: String(po?.number ?? "") }, /* the warehouse is internal: never printed on a document handed to the supplier */ { label: "Validé le", value: d(r.validated_at) }],
          columns: [{ label: "Produit" }, { label: "Quantité", width: 80, align: "right" }],
          rows: lines.map(l => [pn.get(l.product_id as string) ?? "", q(l.quantity)]),
          notes: `Motif : ${r.reason}`,
          signatures: ["Remis par (magasin)", "Transporteur / fournisseur", "Validé par (Admin)"],
        }
      }
    } else if (doc.doc_type === "PVR") {
      const { data: r } = await db.from("stock_scraps").select("*, stock_scrap_lines(product_id, quantity)").eq("id", src).maybeSingle()
      if (r) {
        const lines = (r.stock_scrap_lines ?? []) as Row[]
        const pn = await names(lines.map(l => l.product_id))
        pdf = {
          title: "PV de mise au rebut",
          meta: [{ label: "Dépôt", value: wh.get(r.warehouse_id) ?? "" }, { label: "Préparé par", value: who.get(r.created_by) ?? "" }, { label: "Validé par", value: who.get(r.validated_by) ?? "" }],
          columns: [{ label: "Produit" }, { label: "Quantité", width: 80, align: "right" }],
          rows: lines.map(l => [pn.get(l.product_id as string) ?? "", q(l.quantity)]),
          notes: `Motif : ${r.reason}\nConstat : ${r.justification}`,
          signatures: ["Constaté par", "Témoin", "Validé par (Admin)"],
        }
      }
    } else if (doc.doc_type === "MEX") {
      const { data: r } = await db.from("stock_exceptional_moves").select("*, stock_exceptional_move_lines(product_id, quantity)").eq("id", src).maybeSingle()
      if (r) {
        const lines = (r.stock_exceptional_move_lines ?? []) as Row[]
        const pn = await names(lines.map(l => l.product_id))
        pdf = {
          title: "Bon de mouvement exceptionnel",
          meta: [{ label: "Sens", value: r.direction === "in" ? "Entrée en stock" : "Sortie de stock" }, { label: "Dépôt", value: wh.get(r.warehouse_id) ?? "" }, { label: "Demandé par", value: who.get(r.created_by) ?? "" }, { label: "Validé par", value: who.get(r.validated_by) ?? "" }],
          columns: [{ label: "Produit" }, { label: "Quantité", width: 80, align: "right" }],
          rows: lines.map(l => [pn.get(l.product_id as string) ?? "", q(l.quantity)]),
          notes: `Motif : ${r.reason}\nJustificatif : ${((r.attachments ?? []) as { name?: string }[]).map(a => a.name).join(", ")}`,
          signatures: ["Magasin", "Validé par (Admin)"],
        }
      }
    } else if (doc.doc_type === "BR") {
      const { data: r } = await db.from("purchase_receptions").select("*, purchase_reception_lines(product_id, description, quantity, warehouse_id)").eq("id", src).maybeSingle()
      if (r) {
        const [{ data: po }, { data: ev }] = await Promise.all([
          db.from("purchase_orders").select("number, supplier_name").eq("id", r.order_id).maybeSingle(),
          // supplier's delivery note and reservations, recorded with the reception (REC-038)
          db.from("purchase_order_events").select("payload").eq("order_id", r.order_id).eq("event_type", "reception_request").eq("payload->>reception_id", src).limit(1),
        ])
        const info = ((ev ?? [])[0]?.payload ?? {}) as { supplier_bl?: string | null; supplier_bl_date?: string | null; reserves?: string | null }
        const lines = (r.purchase_reception_lines ?? []) as Row[]
        const { data: sheets } = await db.from("products").select("id, product_code").in("id", lines.map(l => l.product_id).filter(Boolean))
        const codes = new Map(((sheets ?? []) as { id: string; product_code: string | null }[]).map(p => [p.id, p.product_code]))
        pdf = {
          title: "Bon de réception", party: { label: "Fournisseur", name: String(po?.supplier_name ?? "") },
          meta: [{ label: "Commande", value: String(po?.number ?? "") }, { label: "Date de réception", value: d(r.received_at) }, { label: "Saisi par", value: who.get(r.user_id) ?? "" },
            { label: "BL fournisseur", value: [info.supplier_bl, info.supplier_bl_date ? `du ${d(info.supplier_bl_date)}` : null].filter(Boolean).join(" ") || "Non renseigné" }],
          columns: [{ label: "Produit" }, { label: "Dépôt", width: 110 }, { label: "Quantité", width: 70, align: "right" }],
          rows: lines.map(l => [[codes.get(l.product_id as string), l.description].filter(Boolean).join(" - "), wh.get(l.warehouse_id as string) ?? "", q(l.quantity)]),
          notes: [info.reserves ? `Réserves : ${info.reserves}` : null, r.notes && !(info.reserves && String(r.notes).includes(info.reserves)) ? String(r.notes) : null].filter(Boolean).join("\n") || null,
          signatures: ["Livré par (transporteur)", "Réceptionné par (magasin)"],
        }
      }
    }
    if (!pdf) return NextResponse.json({ error: "Pièce d'origine introuvable" }, { status: 404 })

    const bytes = await renderStockDocPdf({ ...pdf, number: (doc.number as string) ?? "", docSettings: docSettings as Row | null })
    return new NextResponse(bytes as unknown as BodyInit, {
      headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${pdf.title} ${doc.number ?? ""}.pdf"` },
    })
  } catch (err) {
    return errorResponse(err)
  }
}
