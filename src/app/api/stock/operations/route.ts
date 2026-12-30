import { NextRequest, NextResponse } from "next/server"
import { createSchemaClient } from "@/lib/supabase/admin"
import { getCompanySchema } from "@/lib/company"
import { errorResponse, requirePermission, requireSchemaAccess } from "@/lib/access"
import { stockEngine } from "@/lib/stock-engine"

// POST { action, ...data } — stock operations of the chantier (decisions GEG of 03/12/2026), always in the ACTIVE
// company (D-C). Drafts are written here after a permission check; every validation is done by ONE database function
// that locks, checks (stock, caps, rights, distinct validator) and writes everything or nothing (migrations
// 20261204120000 → 20261204140000). The database checks the rights a second time: this route cannot be bypassed.
//
// Drafts have no effect on stock. A validated document can no longer be changed or deleted (database triggers).

type Line = Record<string, unknown>
const txt = (v: unknown) => (v == null ? null : String(v).trim() || null)
const num = (v: unknown) => (v === "" || v == null ? null : Number(v))
const lines = (v: unknown): Line[] => (Array.isArray(v) ? (v as Line[]) : [])

export async function POST(req: NextRequest) {
  try {
    const schema = await getCompanySchema()
    const access = await requireSchemaAccess(schema)
    const db = createSchemaClient(schema)
    const body = await req.json() as Record<string, unknown> & { action?: string }
    const user = access.userId
    const need = (key: string) => requirePermission(key, schema)
    const engine = async (fn: string, args: Record<string, unknown>) => {
      const r = await stockEngine(db, fn, args)
      return r.ok ? NextResponse.json(r.data ?? { ok: true }) : r.response
    }
    /** Inserts a draft header and its lines; removes the header if the lines are refused. */
    const draft = async (table: string, header: Record<string, unknown>, lineTable: string, fk: string, rows: Line[]) => {
      if (!rows.length) return NextResponse.json({ error: "Ajoutez au moins une ligne" }, { status: 400 })
      const { data, error } = await db.from(table).insert([header]).select("id").single()
      if (error || !data) return NextResponse.json({ error: error?.message ?? "Création impossible" }, { status: 400 })
      const { error: le } = await db.from(lineTable).insert(rows.map(r => ({ ...r, [fk]: data.id })))
      if (le) { await db.from(table).delete().eq("id", data.id); return NextResponse.json({ error: le.message }, { status: 400 }) }
      return NextResponse.json({ ok: true, id: data.id })
    }

    switch (body.action) {
      // ------------------------------------------------------------------ AR-2 transferts (deux étapes)
      case "transfert.creer": {
        await need("stock.transfert")
        return draft("stock_transfers", { from_warehouse_id: body.from_warehouse_id, to_warehouse_id: body.to_warehouse_id, notes: txt(body.notes), created_by: user },
          "stock_transfer_lines", "transfer_id",
          lines(body.lines).map((l, i) => ({ product_id: l.product_id, quantity: num(l.quantity), position: i })))
      }
      case "transfert.expedier": return engine("transfert_expedier", { p_transfer: body.id, p_user: user })
      case "transfert.receptionner": {
        await need("stock.transfert")
        // CH-14: the engine only reads the reason of a line that received something. The reason of a line of which
        // nothing arrived is written first, on this transfer and only while it is in transit; no quantity is touched here.
        const { data: t } = await db.from("stock_transfers").select("status").eq("id", body.id).maybeSingle()
        if (body.close === true && ["in_transit", "partially_received"].includes(t?.status)) {
          for (const l of lines(body.lines)) {
            if ((num(l.quantity) ?? 0) > 0 || !txt(l.gap_reason)) continue
            const { error } = await db.from("stock_transfer_lines").update({ gap_reason: txt(l.gap_reason) }).eq("id", l.line_id).eq("transfer_id", body.id)
            if (error) return NextResponse.json({ error: error.message }, { status: 400 })
          }
        }
        return engine("transfert_receptionner", {
          p_transfer: body.id, p_user: user, p_close: body.close === true,
          p_lines: lines(body.lines).map(l => ({ line_id: l.line_id, quantity: num(l.quantity) ?? 0, gap_reason: txt(l.gap_reason) })),
        })
      }
      case "transfert.valider_ecart": return engine("transfert_valider_ecart", { p_transfer: body.id, p_user: user, p_note: txt(body.note) })
      case "transfert.annuler": return engine("transfert_annuler", { p_transfer: body.id, p_user: user })

      // ------------------------------------------------------------------ AR-3 inventaires
      case "inventaire.ouvrir":
        await need("stock.inventaire")
        if (!body.warehouse_id) return NextResponse.json({ error: "Choisissez le dépôt à compter" }, { status: 400 })
        return engine("inventaire_ouvrir", {
          p_wh: body.warehouse_id, p_kind: body.kind ?? "mensuel", p_scope: body.scope ?? "complet",
          p_products: Array.isArray(body.products) ? body.products : null, p_user: user, p_notes: txt(body.notes),
        })
      case "inventaire.compter": {
        // comptage à l'aveugle (statut « comptage ») ; recomptage et justification une fois les écarts affichés
        await need("stock.inventaire")
        const { data: s } = await db.from("inventory_sessions").select("status, warehouse_id, kind").eq("id", body.session_id).maybeSingle()
        if (!s || !["comptage", "a_valider"].includes(s.status)) return NextResponse.json({ error: "Cet inventaire n'est plus modifiable" }, { status: 409 })
        if (s.kind === "ajustement") return NextResponse.json({ error: "Un ajustement soumis ne se modifie pas : il est validé ou refusé par un autre Admin." }, { status: 409 })
        for (const c of lines(body.counts)) {
          const q = num(s.status === "comptage" ? c.counted : c.recount)
          if (q != null && !(q >= 0)) return NextResponse.json({ error: "Une quantité comptée est un nombre positif ou zéro" }, { status: 400 })
        }
        const { data: before } = await db.from("inventory_counts").select("product_id, recount").eq("session_id", body.session_id)
        const old = new Map(((before ?? []) as { product_id: string; recount: number | null }[]).map(r => [r.product_id, r.recount == null ? null : Number(r.recount)]))
        for (const c of lines(body.counts)) {
          const patch: Record<string, unknown> = s.status === "comptage"
            ? { counted: num(c.counted), counted_by: user, counted_at: new Date().toISOString() }
            : { recount: num(c.recount), justification: txt(c.justification) }
          if (s.status === "a_valider" && patch.recount != null && (c.recounted === true || patch.recount !== old.get(c.product_id as string))) {
            // a new recount is compared with the stock of that moment: without it, a move recorded after the first
            // count made the session impossible to validate for ever ("recomptez avant de valider")
            const { data: level } = await db.from("stock_levels").select("quantity").eq("warehouse_id", s.warehouse_id).eq("product_id", c.product_id).maybeSingle()
            patch.theoretical = Number(level?.quantity ?? 0)
            patch.recounted_by = user   // whoever recounts cannot validate (checked by the database)
          }
          const { error } = await db.from("inventory_counts").update(patch).eq("session_id", body.session_id).eq("product_id", c.product_id)
          if (error) return NextResponse.json({ error: error.message }, { status: 400 })
        }
        return NextResponse.json({ ok: true })
      }
      // adjustment of one depot (GEG 30/12/2026): Admin only, one justification per gap; no effect before another Admin validates it
      case "ajustement.soumettre": return engine("ajustement_soumettre", {
        p_wh: body.warehouse_id, p_user: user, p_notes: txt(body.notes),
        p_lines: lines(body.lines).map(l => ({ product_id: l.product_id, counted: num(l.counted), shown: num(l.shown), justification: txt(l.justification) })),
      })
      case "inventaire.soumettre": return engine("inventaire_soumettre", { p_session: body.session_id, p_user: user })
      case "inventaire.valider": return engine("inventaire_valider_session", { p_session: body.session_id, p_user: user })
      case "inventaire.annuler": {
        const { data: s } = await db.from("inventory_sessions").select("kind").eq("id", body.session_id).maybeSingle()
        const adjustment = s?.kind === "ajustement"
        await need(adjustment ? "stock.inventaire_valider" : "stock.inventaire")
        if (adjustment && !txt(body.reason)) return NextResponse.json({ error: "Indiquez pourquoi cet ajustement est refusé" }, { status: 400 })
        const { data, error } = await db.from("inventory_sessions").update({ status: "annule", cancelled_by: user, cancelled_at: new Date().toISOString(), cancel_reason: txt(body.reason) })
          .eq("id", body.session_id).in("status", ["comptage", "a_valider"]).select("id")
        if (error) return NextResponse.json({ error: error.message }, { status: 400 })
        return data?.length ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "Seul un inventaire non validé peut être annulé" }, { status: 409 })
      }

      // ------------------------------------------------------------------ AR-4 consommation interne
      case "consommation.creer": {
        await need("stock.mouvement_manuel")
        return draft("internal_consumptions", {
          warehouse_id: body.warehouse_id, reason: txt(body.reason), beneficiary_type: body.beneficiary_type, beneficiary: txt(body.beneficiary),
          responsible_user: body.responsible_user || user, created_by: user,
        }, "internal_consumption_lines", "consumption_id", lines(body.lines).map(l => ({ product_id: l.product_id, quantity: num(l.quantity) })))
      }
      case "consommation.valider": return engine("consommation_valider", { p_id: body.id, p_user: user })

      // ------------------------------------------------------------------ AR-5 / D-A retours et rebut
      case "retour_client.creer": {
        await need("stock.retour_saisir")
        return draft("customer_returns", { invoice_id: body.invoice_id, warehouse_id: body.warehouse_id, reason: txt(body.reason), credit_note_id: body.credit_note_id || null, created_by: user },
          "customer_return_lines", "return_id", lines(body.lines).map(l => ({
            invoice_line_id: l.invoice_line_id, delivery_note_line_id: l.delivery_note_line_id, product_id: l.product_id,
            quantity: num(l.quantity), condition: l.condition === "endommage" ? "endommage" : "bon", notes: txt(l.notes),
          })))
      }
      case "retour_client.preparer": {
        // lignes retournables d'une facture émise : chaque ligne facturée avec le BL qui l'a livrée (D-A : lien facture + BL)
        await need("stock.retour_saisir")
        const { data: inv } = await db.from("invoices").select("id, number, status, order_id, credit_of").eq("number", txt(body.invoice_number) ?? "").maybeSingle()
        if (!inv || inv.credit_of || !["sent", "partial", "paid"].includes(inv.status)) return NextResponse.json({ error: "Facture émise introuvable (un avoir ne peut pas être retourné)" }, { status: 404 })
        const { data: il } = await db.from("invoice_lines").select("id, product_id, description, quantity").eq("invoice_id", inv.id).not("product_id", "is", null)
        const blQ = db.from("delivery_notes").select("id, number, invoice_id, order_id").eq("status", "delivered")
        const { data: bls } = inv.order_id ? await blQ.or(`invoice_id.eq.${inv.id},and(invoice_id.is.null,order_id.eq.${inv.order_id})`) : await blQ.eq("invoice_id", inv.id)
        const blIds = (bls ?? []).map(b => b.id)
        const { data: dl } = blIds.length ? await db.from("delivery_note_lines").select("id, delivery_note_id, product_id, quantity, invoice_line_id").in("delivery_note_id", blIds) : { data: [] }
        const ilIds = (il ?? []).map(l => l.id)
        const { data: deliv } = ilIds.length ? await db.from("invoice_line_delivery").select("invoice_line_id, delivered").in("invoice_line_id", ilIds) : { data: [] }
        const { data: done } = ilIds.length ? await db.from("customer_return_lines").select("invoice_line_id, delivery_note_line_id, quantity, customer_returns!inner(status)").in("invoice_line_id", ilIds).eq("customer_returns.status", "valide") : { data: [] }
        const blNum = new Map((bls ?? []).map(b => [b.id, b.number]))
        const rows = (il ?? []).flatMap(l => (dl ?? []).filter(d => d.product_id === l.product_id && (!d.invoice_line_id || d.invoice_line_id === l.id)).map(d => ({
          invoice_line_id: l.id, delivery_note_line_id: d.id, product_id: l.product_id, description: l.description, bl: blNum.get(d.delivery_note_id) ?? "",
          bl_quantity: Number(d.quantity), delivered: Number((deliv ?? []).find(x => x.invoice_line_id === l.id)?.delivered ?? 0),
          returned: (done ?? []).filter(x => x.invoice_line_id === l.id).reduce((s, x) => s + Number(x.quantity), 0),
        })))
        return NextResponse.json({ invoice: { id: inv.id, number: inv.number }, rows })
      }
      case "retour_fournisseur.preparer": {
        await need("stock.retour_saisir")
        const { data: po } = await db.from("purchase_orders").select("id, number, supplier_name").eq("number", txt(body.order_number) ?? "").maybeSingle()
        if (!po) return NextResponse.json({ error: "Commande fournisseur introuvable" }, { status: 404 })
        const { data: recs } = await db.from("purchase_receptions").select("id, number, purchase_reception_lines(id, product_id, description, quantity, warehouse_id)").eq("order_id", po.id)
        const recLines = (recs ?? []).flatMap(r => ((r.purchase_reception_lines ?? []) as { id: string; product_id: string | null; description: string; quantity: number; warehouse_id: string | null }[])
          .filter(l => l.product_id).map(l => ({ ...l, reception: r.number })))
        const ids = recLines.map(l => l.id)
        const { data: done } = ids.length ? await db.from("supplier_return_lines").select("reception_line_id, quantity, supplier_returns!inner(status)").in("reception_line_id", ids).eq("supplier_returns.status", "valide") : { data: [] }
        return NextResponse.json({ order: po, rows: recLines.map(l => ({
          reception_line_id: l.id, product_id: l.product_id, description: l.description, reception: l.reception, warehouse_id: l.warehouse_id,
          received: Number(l.quantity), returned: (done ?? []).filter(x => x.reception_line_id === l.id).reduce((s, x) => s + Number(x.quantity), 0),
        })) })
      }
      case "retour_client.valider": return engine("retour_client_valider", { p_id: body.id, p_user: user })
      case "retour_client.lier_avoir": {
        // avoir éventuel, jamais créé automatiquement : on le rattache au retour (même facture d'origine)
        await need("stock.retour_saisir")
        const { data: ret } = await db.from("customer_returns").select("invoice_id").eq("id", body.id).maybeSingle()
        const { data: cn } = await db.from("invoices").select("credit_of").eq("id", body.credit_note_id).maybeSingle()
        if (!ret || !cn || cn.credit_of !== ret.invoice_id) return NextResponse.json({ error: "L'avoir doit porter sur la facture du retour" }, { status: 400 })
        const { error } = await db.from("customer_returns").update({ credit_note_id: body.credit_note_id }).eq("id", body.id)
        return error ? NextResponse.json({ error: error.message }, { status: 400 }) : NextResponse.json({ ok: true })
      }
      case "retour_fournisseur.creer": {
        await need("stock.retour_saisir")
        return draft("supplier_returns", { order_id: body.order_id, warehouse_id: body.warehouse_id, reason: txt(body.reason), created_by: user },
          "supplier_return_lines", "return_id", lines(body.lines).map(l => ({ reception_line_id: l.reception_line_id, product_id: l.product_id, quantity: num(l.quantity) })))
      }
      case "retour_fournisseur.valider": return engine("retour_fournisseur_valider", { p_id: body.id, p_user: user })
      case "retour_fournisseur.avoir": {
        await need("stock.retour_saisir")
        if (!["attendu", "recu", "sans_objet"].includes(String(body.credit_status))) return NextResponse.json({ error: "Statut invalide" }, { status: 400 })
        const { error } = await db.from("supplier_returns").update({ credit_status: body.credit_status, supplier_credit_ref: txt(body.supplier_credit_ref) }).eq("id", body.id)
        return error ? NextResponse.json({ error: error.message }, { status: 400 }) : NextResponse.json({ ok: true })
      }
      case "rebut.creer": {
        await need("stock.retour_saisir")
        const files = lines(body.attachments).map(a => ({ path: String(a.path ?? ""), name: String(a.name ?? "") }))
        if (files.some(a => !a.path.startsWith(`${schema}/PVR-constats/`))) return NextResponse.json({ error: "Justificatif inconnu : joignez-le à nouveau" }, { status: 400 })
        return draft("stock_scraps", {
          warehouse_id: body.warehouse_id, reason: txt(body.reason), justification: txt(body.justification),
          attachments: files, created_by: user,
        }, "stock_scrap_lines", "scrap_id", lines(body.lines).map(l => ({ product_id: l.product_id, quantity: num(l.quantity) })))
      }
      case "rebut.valider": return engine("rebut_valider", { p_id: body.id, p_user: user })
      // ------------------------------------------------------------------ mouvements exceptionnels (GEG 29/12/2026)
      case "exceptionnel.creer": {
        await need("stock.mouvement_manuel")
        const reason = txt(body.reason) ?? ""
        if (!["in", "out"].includes(String(body.direction))) return NextResponse.json({ error: "Choisissez une entrée ou une sortie" }, { status: 400 })
        if (reason.length < 5) return NextResponse.json({ error: "Motif obligatoire : décrivez ce qui s'est passé" }, { status: 400 })
        // the reason is read again by the database (stock_procedure_dediee): whatever has its own procedure goes through it
        if (body.no_process !== true) return NextResponse.json({ error: "Indiquez de quoi il s'agit : un mouvement exceptionnel est réservé aux cas sans procédure dédiée." }, { status: 400 })
        const files = lines(body.attachments).map(a => ({ path: String(a.path ?? ""), name: String(a.name ?? "") }))
        if (!files.length) return NextResponse.json({ error: "Justificatif obligatoire : joignez un document ou une photo" }, { status: 400 })
        if (files.some(a => !a.path.startsWith(`${schema}/MEX-justificatifs/`))) return NextResponse.json({ error: "Justificatif inconnu : joignez-le à nouveau" }, { status: 400 })
        const rows = lines(body.lines).map(l => ({ product_id: l.product_id, quantity: num(l.quantity) }))
        if (rows.some(l => !l.product_id || !(Number(l.quantity) > 0))) return NextResponse.json({ error: "Chaque ligne a un produit et une quantité supérieure à zéro" }, { status: 400 })
        return draft("stock_exceptional_moves", { direction: body.direction, warehouse_id: body.warehouse_id, reason, attachments: files, created_by: user, no_process: true }, "stock_exceptional_move_lines", "move_id", rows)
      }
      case "exceptionnel.valider": return engine("exceptionnel_valider", { p_id: body.id, p_user: user })
      case "exceptionnel.refuser": return engine("exceptionnel_refuser", { p_id: body.id, p_user: user, p_note: txt(body.note) })
      case "brouillon.supprimer": {
        // un brouillon (aucun effet sur le stock) peut être supprimé par qui peut le préparer
        const table = ({ consommation: "internal_consumptions", retour_client: "customer_returns", retour_fournisseur: "supplier_returns", rebut: "stock_scraps" } as Record<string, string>)[String(body.kind)]
        if (!table) return NextResponse.json({ error: "Type inconnu" }, { status: 400 })
        await need(table === "internal_consumptions" ? "stock.mouvement_manuel" : "stock.retour_saisir")
        const { data, error } = await db.from(table).delete().eq("id", body.id).eq("status", "brouillon").select("id")
        if (error) return NextResponse.json({ error: error.message }, { status: 400 })
        return data?.length ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "Seul un brouillon peut être supprimé" }, { status: 409 })
      }

      // ------------------------------------------------------------------ AR-11 doublons
      case "doublon.signaler": return engine("doublon_signaler", { p_kind: body.kind, p_id: body.id, p_user: user })
      case "doublon.approuver": return engine("doublon_approuver", { p_kind: body.kind, p_id: body.id, p_user: user, p_note: txt(body.note) })

      // ------------------------------------------------------------------ AR-6 valorisation
      case "cump.initialiser":
        return engine("cump_initialiser", { p_product: body.product_id, p_unit_cost: num(body.unit_cost), p_note: txt(body.note), p_user: user })
      case "cump.definitif": return engine("cump_couts_definitifs", { p_order: body.order_id, p_user: user, p_note: txt(body.note) })

      // ------------------------------------------------------------------ STK-11 fiche de stock (quantités seulement, aucune valeur)
      case "fiche.stock": {
        await need("stock.voir")
        const { data, error } = await db.rpc("fiche_stock", { p_product: body.product_id, p_warehouse: body.warehouse_id || null, p_from: body.from || null, p_to: body.to || null })
        return error ? NextResponse.json({ error: error.message }, { status: 400 }) : NextResponse.json({ rows: data ?? [] })
      }

      // ------------------------------------------------------------------ AR-14 seuils
      case "seuil.modifier": {
        await need("stock.seuils")
        const min = num(body.min_stock)
        if (min != null && !(min >= 0)) return NextResponse.json({ error: "Seuil invalide" }, { status: 400 })
        const { error } = await db.from("products").update({ min_stock: min, min_stock_alert: body.alert !== false }).eq("id", body.product_id)
        return error ? NextResponse.json({ error: error.message }, { status: 400 }) : NextResponse.json({ ok: true })
      }

      default:
        return NextResponse.json({ error: "Action inconnue" }, { status: 400 })
    }
  } catch (err) {
    return errorResponse(err)
  }
}
