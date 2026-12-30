import React from "react"
import { Document, Page, View, Text, Image, StyleSheet, renderToBuffer } from "@react-pdf/renderer"

// AR-15 (décision GEG du 03/12/2026) : modèle commun des documents de stock internes (bon de transfert, PV
// d'inventaire, bon de sortie interne, retours client / fournisseur, PV de rebut), repris de la présentation du bon de
// livraison. Quantités seulement : aucune valeur n'est imprimée (AR-16). Zone de signatures pour l'exemplaire signé.
export interface StockDocPdf {
  title: string
  number: string
  party?: { label: string; name: string } | null
  meta: { label: string; value: string }[]
  columns: { label: string; width?: number; align?: "left" | "right" }[]
  rows: string[][]
  notes?: string | null
  signatures: string[]
  docSettings?: Record<string, unknown> | null
}

export async function renderStockDocPdf(p: StockDocPdf): Promise<Buffer> {
  const ds = p.docSettings
  const color = (ds?.brand_color as string) ?? "#1e3a5f"
  const companyName = (ds?.company_name as string) ?? "Global Energy Group SAS"
  const addr1 = (ds?.address_line1 as string) ?? ""
  const city = (ds?.city as string) ?? ""
  const logoUrl = (ds?.logo_url as string) ?? null

  const s = StyleSheet.create({
    page: { fontFamily: "Helvetica", fontSize: 9, color: "#111", padding: 0 },
    stripe: { height: 4, backgroundColor: color },
    header: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", padding: "14 20 12 20", borderBottomWidth: 1, borderBottomColor: "#eee" },
    logo: { height: 40, marginBottom: 6, objectFit: "contain" as const },
    coName: { fontSize: 11, fontWeight: "bold", marginBottom: 2 },
    coDetail: { fontSize: 8, color: "#777", lineHeight: 1.6 },
    docLabel: { fontSize: 8, color: "#999", textTransform: "uppercase", letterSpacing: 1.2, marginBottom: 3, textAlign: "right" },
    docNumber: { fontSize: 20, fontWeight: "bold", letterSpacing: -0.5, textAlign: "right" },
    party: { padding: "12 20 0 20" },
    partyLabel: { fontSize: 7, color: "#bbb", textTransform: "uppercase", letterSpacing: 0.8, marginBottom: 3 },
    partyName: { fontSize: 13, fontWeight: "bold" },
    metaBar: { flexDirection: "row", flexWrap: "wrap", margin: "10 20 0 20", borderWidth: 1, borderColor: "#eee", borderRadius: 6, backgroundColor: "#fafafa" },
    metaCell: { width: "33.33%", padding: "7 10" },
    metaLabel: { fontSize: 7, color, textTransform: "uppercase", letterSpacing: 0.6, marginBottom: 2, fontWeight: "bold" },
    metaValue: { fontSize: 9, fontWeight: "bold" },
    table: { margin: "12 20 0 20" },
    th: { flexDirection: "row", backgroundColor: color, padding: "6 8" },
    thText: { fontSize: 7.5, color: "#fff", textTransform: "uppercase", fontWeight: "bold" },
    tr: { flexDirection: "row", borderBottomWidth: 1, borderBottomColor: "#ddd", padding: "6 8" },
    trEven: { backgroundColor: "#f7f7f7" },
    td: { fontSize: 8.5, color: "#222" },
    notes: { margin: "10 20 0 20", borderLeftWidth: 3, borderLeftColor: color, padding: "8 10", backgroundColor: "#f5f7fa" },
    notesText: { fontSize: 8.5, color: "#555", lineHeight: 1.5 },
    sigZone: { flexDirection: "row", margin: "34 20 0 20", gap: 16 },
    sigBox: { flex: 1, height: 70, borderWidth: 1, borderColor: "#ccc", borderRadius: 4, padding: 6 },
    sigLabel: { fontSize: 7.5, color: "#555" },
    sigHint: { fontSize: 6.5, color: "#aaa", marginTop: 2 },
    footer: { position: "absolute", bottom: 12, left: 20, right: 20, fontSize: 7, color: "#aaa", textAlign: "center" },
  })
  const cell = (i: number) => ({ flex: p.columns[i].width ? undefined : 1, width: p.columns[i].width, textAlign: p.columns[i].align ?? "left", paddingLeft: i && !p.columns[i].align ? 10 : 0 })

  const doc = (
    <Document>
      <Page size="A4" style={s.page}>
        <View style={s.stripe} />
        <View style={s.header}>
          <View>
            {logoUrl ? <Image src={logoUrl} style={s.logo} /> : null}
            <Text style={s.coName}>{companyName}</Text>
            <Text style={s.coDetail}>{addr1}{city ? `\n${city}` : ""}</Text>
          </View>
          <View>
            <Text style={s.docLabel}>{p.title}</Text>
            <Text style={s.docNumber}>{p.number}</Text>
          </View>
        </View>
        {p.party && <View style={s.party}><Text style={s.partyLabel}>{p.party.label}</Text><Text style={s.partyName}>{p.party.name}</Text></View>}
        <View style={s.metaBar}>
          {p.meta.map((m, i) => <View key={i} style={s.metaCell}><Text style={s.metaLabel}>{m.label}</Text><Text style={s.metaValue}>{m.value || "-"}</Text></View>)}
        </View>
        <View style={s.table}>
          <View style={s.th} fixed>
            {p.columns.map((c, i) => <Text key={i} style={[s.thText, cell(i)]}>{c.label}</Text>)}
          </View>
          {p.rows.map((r, j) => (
            <View key={j} style={[s.tr, j % 2 === 1 ? s.trEven : {}]} wrap={false}>
              {r.map((v, i) => <Text key={i} style={[s.td, cell(i)]}>{v}</Text>)}
            </View>
          ))}
        </View>
        {p.notes ? <View style={s.notes}><Text style={s.notesText}>{p.notes}</Text></View> : null}
        <View style={s.sigZone} wrap={false}>
          {p.signatures.map((l, i) => <View key={i} style={s.sigBox}><Text style={s.sigLabel}>{l}</Text><Text style={s.sigHint}>Nom, date et signature</Text></View>)}
        </View>
        <Text style={s.footer} fixed render={({ pageNumber, totalPages }) => `${p.title} ${p.number} - page ${pageNumber} / ${totalPages} - l'exemplaire signé est à déposer dans le CRM`} />
      </Page>
    </Document>
  )
  return renderToBuffer(doc)
}
