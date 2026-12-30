import React from "react"
import { Document, Page, View, Text, Image, StyleSheet, renderToBuffer } from "@react-pdf/renderer"

/** Purchase order sent to the supplier: same presentation as the former print page. Nothing internal is accepted here:
 *  no depot, internal note, third-party fee, unit cost nor commission. */
export interface PurchasePdf {
  number: string; mention: string | null; currency: string; orderDate: string; expectedDate: string | null; paymentDue: string | null
  supplier: { name: string; lines: string[] }; supplierReference: string | null; incoterm: string | null
  lines: { code: string; description: string; packaging: string; quantity: number; price: number }[]
  discountPct: number; fees: { label: string; amount: number }[]; taxRate: number | null; taxLabel: string | null
  notes: string | null; conditions: string | null; docSettings: Record<string, unknown> | null
}
const NO_DECIMAL = ["GNF", "XOF"]
/** Plain spaces: the thin space of the French format does not exist in the PDF font. */
export const pdfNumber = (v: number, max = 3) => v.toLocaleString("fr-FR", { maximumFractionDigits: max }).replace(/[\u202f\u00a0]/g, " ")

export async function renderPurchaseOrderPdf(p: PurchasePdf): Promise<Buffer> {
  const ds = p.docSettings ?? {}
  const g = (k: string, fallback = "") => ((ds[k] as string | null) ?? fallback)
  const color = g("brand_color", "#1e3a5f")
  const dec = NO_DECIMAL.includes(p.currency) ? 0 : 2
  const m = (v: number) => `${v.toLocaleString("fr-FR", { minimumFractionDigits: dec, maximumFractionDigits: dec }).replace(/[\u202f\u00a0]/g, " ")} ${p.currency}`
  const day = (s: string) => new Date(`${s.slice(0, 10)}T12:00:00Z`).toLocaleDateString("fr-FR", { timeZone: "Africa/Conakry" })
  const goods = p.lines.reduce((s, l) => s + l.quantity * l.price, 0)
  const discount = goods * p.discountPct / 100
  const ht = goods - discount + p.fees.reduce((s, f) => s + f.amount, 0)
  const tax = p.taxRate == null ? null : ht * p.taxRate / 100

  const s = StyleSheet.create({
    page: { fontFamily: "Helvetica", fontSize: 9, color: "#111", paddingBottom: 46 },
    stripe: { height: 4, backgroundColor: color },
    header: { flexDirection: "row", justifyContent: "space-between", padding: "16 24 14 24", borderBottomWidth: 1, borderBottomColor: "#eee" },
    logo: { height: 42, marginBottom: 6, objectFit: "contain", alignSelf: "flex-start" },
    co: { fontSize: 11, fontWeight: "bold", marginBottom: 2 }, small: { fontSize: 8, color: "#666", lineHeight: 1.5 },
    docLabel: { fontSize: 10, color, fontWeight: "bold", textAlign: "right", marginBottom: 3 }, docNumber: { fontSize: 18, fontWeight: "bold", textAlign: "right" }, mention: { fontSize: 9, color: "#b45309", textAlign: "right", marginTop: 4 },
    box: { margin: "12 24 0 24", padding: 10, borderWidth: 1, borderColor: "#ddd", borderRadius: 5, backgroundColor: "#f8fafc" },
    label: { fontSize: 7.5, color: "#666", marginBottom: 2 }, strong: { fontSize: 12, fontWeight: "bold" },
    meta: { flexDirection: "row", flexWrap: "wrap", margin: "10 24 0 24", borderWidth: 1, borderColor: "#eee", borderRadius: 5 }, metaCell: { width: "33.33%", padding: "6 10" }, metaValue: { fontSize: 9.5, fontWeight: "bold" },
    table: { margin: "14 24 0 24" }, th: { flexDirection: "row", backgroundColor: color, padding: "6 8" }, thT: { fontSize: 8, color: "#fff", fontWeight: "bold" },
    tr: { flexDirection: "row", padding: "6 8", borderBottomWidth: 1, borderBottomColor: "#e5e5e5" }, td: { fontSize: 9 },
    totals: { marginTop: 10, marginRight: 24, alignSelf: "flex-end", width: 250 }, tot: { flexDirection: "row", justifyContent: "space-between", padding: "4 0", borderBottomWidth: 1, borderBottomColor: "#eee" },
    grand: { flexDirection: "row", justifyContent: "space-between", paddingTop: 6, borderTopWidth: 1.5, borderTopColor: color }, grandT: { fontSize: 11, fontWeight: "bold" },
    block: { margin: "14 24 0 24" }, blockT: { fontSize: 9, fontWeight: "bold", color, marginBottom: 4 }, blockB: { fontSize: 9, color: "#333", lineHeight: 1.5 },
    sign: { flexDirection: "row", gap: 16, margin: "24 24 0 24" }, signBox: { flex: 1, height: 64, borderWidth: 1, borderColor: "#ccc", borderRadius: 4, padding: 6 },
    footer: { position: "absolute", bottom: 0, left: 0, right: 0, backgroundColor: color, padding: "9 24", flexDirection: "row", justifyContent: "space-between" }, footT: { fontSize: 8, color: "#fff" },
  })
  const w = [62, undefined, 62, 48, 80, 90]
  const cell = (i: number) => ({ width: w[i], flex: w[i] ? undefined : 1, textAlign: (i > 2 ? "right" : "left") as "right" | "left", paddingRight: i < 3 ? 6 : 0 })
  const metas = [["Date de commande", day(p.orderDate)], p.expectedDate && ["Arrivée prévue", day(p.expectedDate)], p.paymentDue && ["Échéance de paiement", day(p.paymentDue)], p.supplierReference && ["Votre référence", p.supplierReference], p.incoterm && ["Incoterm", p.incoterm], ["Devise", p.currency]].filter(Boolean) as [string, string][]
  const logo = g("logo_url")
  return renderToBuffer(
    <Document title={`Bon de commande ${p.number}`}>
      <Page size="A4" style={s.page}>
        <View style={s.stripe} fixed />
        <View style={s.header}>
          <View>
            {/* eslint-disable-next-line jsx-a11y/alt-text */}
            {logo ? <Image src={logo} style={s.logo} /> : null}
            <Text style={s.co}>{g("company_name", "Global Energy Group")}</Text>
            {[g("address_line1"), g("address_line2"), [g("city"), g("country")].filter(Boolean).join(", "), g("rccm") && `RCCM : ${g("rccm")}`, g("nif") && `NIF : ${g("nif")}`].filter(Boolean).map((t, i) => <Text key={i} style={s.small}>{t}</Text>)}
          </View>
          <View><Text style={s.docLabel}>Bon de commande</Text><Text style={s.docNumber}>{p.number}</Text>{p.mention ? <Text style={s.mention}>{p.mention}</Text> : null}</View>
        </View>
        <View style={s.box}><Text style={s.label}>Fournisseur</Text><Text style={s.strong}>{p.supplier.name}</Text>{p.supplier.lines.map((t, i) => <Text key={i} style={s.small}>{t}</Text>)}</View>
        <View style={s.meta}>{metas.map(([k, v]) => <View key={k} style={s.metaCell}><Text style={s.label}>{k}</Text><Text style={s.metaValue}>{v}</Text></View>)}</View>
        <View style={s.table}>
          <View style={s.th} fixed>{["Code", "Désignation", "Condit.", "Quantité", "Prix unit. HT", "Montant HT"].map((t, i) => <Text key={t} style={[s.thT, cell(i)]}>{t}</Text>)}</View>
          {p.lines.map((l, r) => <View key={r} style={s.tr} wrap={false}>{[l.code, l.description, l.packaging, pdfNumber(l.quantity), m(l.price), m(l.quantity * l.price)].map((t, i) => <Text key={i} style={[s.td, cell(i)]}>{t}</Text>)}</View>)}
        </View>
        <View style={s.totals} wrap={false}>
          <View style={s.tot}><Text>Marchandises HT</Text><Text>{m(goods)}</Text></View>
          {discount > 0 ? <View style={s.tot}><Text>Remise ({pdfNumber(p.discountPct)} %)</Text><Text>- {m(discount)}</Text></View> : null}
          {p.fees.map((f, i) => <View key={i} style={s.tot}><Text>{f.label}</Text><Text>{m(f.amount)}</Text></View>)}
          <View style={tax == null ? s.grand : s.tot}><Text style={tax == null ? s.grandT : {}}>Total HT</Text><Text style={tax == null ? s.grandT : {}}>{m(ht)}</Text></View>
          {tax != null ? <><View style={s.tot}><Text>{p.taxLabel}</Text><Text>{m(tax)}</Text></View><View style={s.grand}><Text style={s.grandT}>Total TTC</Text><Text style={s.grandT}>{m(ht + tax)}</Text></View></> : null}
        </View>
        {p.notes ? <View style={s.block}><Text style={s.blockT}>Notes</Text><Text style={s.blockB}>{p.notes}</Text></View> : null}
        {p.conditions ? <View style={s.block}><Text style={s.blockT}>Conditions commerciales</Text><Text style={s.blockB}>{p.conditions}</Text></View> : null}
        <View style={s.sign} wrap={false}><View style={s.signBox}><Text style={s.label}>Pour {g("company_name", "GEG")} (nom, date, signature)</Text></View><View style={s.signBox}><Text style={s.label}>Accord du fournisseur (nom, date, signature)</Text></View></View>
        <View style={s.footer} fixed><Text style={s.footT}>{[g("phone"), g("email"), g("website")].filter(Boolean).join("  |  ")}</Text><Text style={s.footT} render={({ pageNumber, totalPages }) => `${pageNumber} / ${totalPages}`} /></View>
      </Page>
    </Document>)
}
