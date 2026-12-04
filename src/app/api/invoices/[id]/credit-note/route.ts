import { NextRequest, NextResponse } from "next/server"
import { createCompanyClient } from "@/lib/company"

type CreditKind = "commercial" | "annulation" | "retour"

/**
 * D-A (décision GEG du 03/12/2026) : trois types d'avoir, aucun ne touche au stock.
 * - commercial : mêmes lignes que la facture, en négatif (geste, erreur de prix) ; quantités à livrer inchangées ;
 * - annulation : reprend seulement le reste à livrer de chaque ligne (libère la réservation) ;
 * - retour     : plafonné au livré, déduction faite des avoirs de retour déjà émis ; la remise en stock se fait
 *                séparément par un bon de retour client validé.
 * Les plafonds sont aussi contrôlés par la base à l'émission (deux avoirs simultanés ne peuvent pas les dépasser).
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const body = await req.json() as { reason?: string; kind?: CreditKind }
  const kind: CreditKind = body.kind ?? "commercial"
  if (!["commercial", "annulation", "retour"].includes(kind)) {
    return NextResponse.json({ error: "Type d'avoir invalide" }, { status: 400 })
  }
  const { reason } = body
  const { db } = await createCompanyClient()

  const { data: orig, error: origErr } = await db
    .from("invoices")
    .select("number, account_id, currency, due_date, notes, status")
    .eq("id", id)
    .single()

  if (origErr || !orig) return NextResponse.json({ error: "Facture introuvable" }, { status: 404 })

  if (!["sent", "partial", "paid"].includes(orig.status)) {
    return NextResponse.json({ error: "Une note de crédit ne peut être créée que sur une facture confirmée" }, { status: 400 })
  }

  const { data: origLines } = await db
    .from("invoice_lines")
    .select("id, description, quantity, unit_price, discount, position, tva_rate, product_id, line_type, print_on_pdf, print_on_delivery")
    .eq("invoice_id", id)
    .order("position")

  // Quantités reprises par ligne selon le type d'avoir
  let qtyFor: (lineId: string, invoiced: number) => number = (_l, invoiced) => invoiced
  if (kind !== "commercial") {
    const { data: deliv } = await db.from("invoice_line_delivery").select("invoice_line_id, delivered, remaining").eq("invoice_id", id)
    const byLine = new Map((deliv ?? []).map(d => [d.invoice_line_id as string, d]))
    const credited = new Map<string, number>()
    // GEG 04/12/2026: a "retour" credit note is tied to the PHYSICAL return: it takes back only what came back
    // (validated customer return slips), not yet credited. The stock entry was already made by the return slip.
    const returned = new Map<string, number>()
    if (kind === "retour") {
      const { data: rets } = await db.from("customer_returns").select("customer_return_lines(invoice_line_id, quantity)")
        .eq("invoice_id", id).eq("status", "valide")
      for (const r of rets ?? []) for (const l of (r.customer_return_lines ?? []) as { invoice_line_id: string; quantity: number }[]) {
        returned.set(l.invoice_line_id, (returned.get(l.invoice_line_id) ?? 0) + Number(l.quantity))
      }
      const { data: prev } = await db.from("invoices").select("id, invoice_lines(credit_of_line, quantity)")
        .eq("credit_of", id).eq("credit_kind", "retour").in("status", ["sent", "partial", "paid"])
      for (const inv of prev ?? []) for (const l of (inv.invoice_lines ?? []) as { credit_of_line: string | null; quantity: number }[]) {
        if (l.credit_of_line) credited.set(l.credit_of_line, (credited.get(l.credit_of_line) ?? 0) + Math.abs(Number(l.quantity)))
      }
    }
    qtyFor = (lineId) => {
      const d = byLine.get(lineId)
      if (!d) return 0   // service, remise ou commentaire : pas de marchandise à annuler ou retourner
      return kind === "annulation" ? Number(d.remaining)
        : Math.max(Math.min(Number(d.delivered), returned.get(lineId) ?? 0) - (credited.get(lineId) ?? 0), 0)
    }
  }

  const lines = (origLines ?? [])
    .map(l => ({ l, q: l.line_type === "comment" ? 0 : qtyFor(l.id, Number(l.quantity)) }))
    .filter(({ l, q }) => l.line_type === "comment" ? kind === "commercial" : q > 0)
  if (!lines.some(({ l }) => l.line_type !== "comment")) {
    return NextResponse.json({
      error: kind === "annulation" ? "Rien à annuler : toute la marchandise de cette facture a été livrée."
        : kind === "retour" ? "Rien à avoirer : aucune marchandise revenue (bon de retour client validé) qui ne soit déjà couverte par un avoir de retour. Validez d'abord le retour physique."
        : "Facture sans ligne",
    }, { status: 400 })
  }

  // numbering unchanged from production (AVR-YYYY-MM-NNNN, count + 1): the numbering rework belongs to the general deployment
  const year = new Date().getFullYear()
  const month = String(new Date().getMonth() + 1).padStart(2, "0")
  const { count } = await db.from("invoices").select("*", { count: "exact", head: true }).ilike("number", "AVR-%")
  const number = `AVR-${year}-${month}-${String((count ?? 0) + 1).padStart(4, "0")}`
  const kindLabel = { commercial: "Avoir commercial", annulation: "Annulation de marchandise non livrée", retour: "Retour de marchandise" }[kind]
  const noteText = [
    `${kindLabel} sur facture ${orig.number}`,
    reason ? `Motif : ${reason}` : null,
    orig.notes,
  ].filter(Boolean).join("\n")

  const { data: creditNote, error: cnErr } = await db
    .from("invoices")
    .insert([{
      number,
      account_id: orig.account_id,
      currency: orig.currency,
      status: "draft",
      issue_date: new Date().toISOString().split("T")[0],
      due_date: orig.due_date ?? null,
      notes: noteText,
      credit_of: id,
      credit_kind: kind,
    }])
    .select("id")
    .single()

  if (cnErr || !creditNote) return NextResponse.json({ error: cnErr?.message ?? "Erreur création avoir" }, { status: 500 })

  const cnLines = lines.map(({ l, q }) => ({
    invoice_id: creditNote.id,
    description: l.description,
    quantity: l.line_type === "comment" ? Number(l.quantity) : -q,
    unit_price: Number(l.unit_price),
    discount: Number(l.discount) || 0,
    tva_rate: Number(l.tva_rate) || 0,
    position: l.position,
    product_id: l.product_id ?? null,
    line_type: l.line_type ?? "product",
    print_on_pdf: l.print_on_pdf !== false,
    print_on_delivery: l.print_on_delivery === true,
    credit_of_line: l.line_type === "comment" ? null : l.id,
  }))

  const { error: lineErr } = await db.from("invoice_lines").insert(cnLines)
  if (lineErr) {
    await db.from("invoices").delete().eq("id", creditNote.id)
    return NextResponse.json({ error: lineErr.message }, { status: 500 })
  }

  return NextResponse.json({ id: creditNote.id, number })
}
