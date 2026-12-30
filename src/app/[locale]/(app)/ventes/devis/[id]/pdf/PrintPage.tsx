"use client"

import { useEffect, useState } from "react"
import { formatDate, shortDash } from "@/lib/utils"
import { termRows } from "@/lib/quote-terms"

const NO_DECIMAL_CURRENCIES = ["GNF", "XOF"]

function fmt(value: number, decimals = 0): string {
  const parts = value.toFixed(decimals).split(".")
  parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, " ")
  return decimals > 0 ? parts.join(".") : parts[0]
}

function fmtAmt(value: number, currency: string): string {
  const decimals = NO_DECIMAL_CURRENCIES.includes(currency) ? 0 : 2
  return fmt(value, decimals)
}

interface Line {
  id: string
  description: string
  quantity: number
  unit_price: number
  discount: number
  tva_rate?: number
  image_url?: string | null
  unit_label?: string | null
  product: { name: string; reference: string | null } | null
  // "comment": text only, printed full width when print_on_pdf is not false (quote)
  // or when print_on_delivery is true (delivery note variant)
  line_type?: string | null
  print_on_pdf?: boolean | null
  print_on_delivery?: boolean | null
}

const isComment = (l: Line) => l.line_type === "comment"

interface BankDetails {
  swift?: string
  tva_key?: string
}

interface DocSettings {
  company_name?: string | null
  tagline?: string | null
  address_line1?: string | null
  address_line2?: string | null
  city?: string | null
  phone?: string | null
  email?: string | null
  website?: string | null
  nif?: string | null
  rccm?: string | null
  logo_url?: string | null
  tva_rate?: number | null
  brand_color?: string | null
  bank_details?: BankDetails | null
}

interface BankAccount {
  institution: string | null
  account_number: string | null
  swift: string | null
  iban: string | null
  currency: string
}

interface Props {
  id: string
  number: string
  status: string
  currency: string
  createdAt: string
  validUntil: string | null
  notes: string | null
  accountName: string
  accountCountry: string | null
  accountNif: string | null
  salespersonName: string | null
  deliveryAddress?: string | null
  paymentTerms?: string | null
  termsConditions?: Record<string, string> | null
  /** « Conditions générales » of the quote (free text), printed under the Terms & Conditions (REG-09) */
  generalConditions?: string | null
  lines: Line[]
  locale: string
  docType: "devis" | "bon-livraison"
  docSettings?: DocSettings | null
  bankAccounts?: BankAccount[]
}


export default function PrintPage({
  id, number, status, currency, createdAt, validUntil, notes,
  accountName, accountCountry, accountNif, salespersonName, deliveryAddress, paymentTerms,
  termsConditions, generalConditions,
  lines: allLines, locale, docType, docSettings, bankAccounts = [],
}: Props) {
  const [showImages, setShowImages] = useState(true)
  // Sales lines carry the amounts; comment lines are printed but never counted:
  // on the quote when print_on_pdf, on the delivery note when print_on_delivery
  const lines = allLines.filter(l => !isComment(l))
  const printedLines = allLines.filter(l => !isComment(l) || (docType === "bon-livraison" ? l.print_on_delivery === true : l.print_on_pdf !== false))

  useEffect(() => {
    document.title = `${docType === "bon-livraison" ? "BL" : status === "confirmed" ? "BC" : "DEVIS"} - ${number}`
  }, [number, status, docType])

  const color = docSettings?.brand_color ?? "#1e3a5f"
  const colorLight = color + "14"
  const tvaRate = lines.some(l => (l.tva_rate ?? 0) > 0) ? 18 : 0
  const companyName = docSettings?.company_name ?? "Global Energy Group SAS"
  const tagline = docSettings?.tagline ?? "Beyond Limits."
  const addr1 = docSettings?.address_line1 ?? "Imm. Marbella"
  const addr2 = docSettings?.address_line2 ?? null
  const city = docSettings?.city ?? "Lambanyii - Conakry"
  const phone = docSettings?.phone ?? "+224 613 04 40 20"
  const email = docSettings?.email ?? null
  const website = docSettings?.website ?? "www.globalenergygroup.com"
  const nif = docSettings?.nif ?? "446243099"
  const rccm = docSettings?.rccm ?? null
  const logoUrl = docSettings?.logo_url ?? null
  const bankMeta = (docSettings?.bank_details as BankDetails | null) ?? { tva_key: "5X" }

  const BANK_ACCOUNTS = bankAccounts

  const docLabel = docType === "bon-livraison" ? "BON DE LIVRAISON"
    : status === "confirmed" ? "BON DE COMMANDE"
    : "DEVIS"

  const totalHT = lines.reduce((s, l) => s + l.quantity * l.unit_price * (1 - (l.discount ?? 0) / 100), 0)
  const tvaAmt = lines.reduce((s, l) => {
    const sub = l.quantity * l.unit_price * (1 - (l.discount ?? 0) / 100)
    return s + sub * (l.tva_rate ?? tvaRate) / 100
  }, 0)
  const totalTTC = totalHT + tvaAmt
  const cur = currency === "GNF" ? "FG" : currency

  return (
    <>
      <style>{`
        * { margin: 0; padding: 0; box-sizing: border-box; }
        html, body { font-family: 'Helvetica Neue', Arial, sans-serif; font-size: 11px; color: #111; background: #d0d0d0; }
        .no-print { position: fixed; top: 16px; right: 16px; display: flex; gap: 8px; z-index: 999; }
        .btn { padding: 10px 22px; border-radius: 8px; font-size: 13px; font-weight: 600; cursor: pointer; border: none; transition: opacity .15s; }
        .btn:hover { opacity: .85; }
        .btn-primary { background: ${color}; color: white; }
        .btn-secondary { background: #e5e5e5; color: #333; }

        /* ── LAYOUT PAGE ── */
        .page { width: 210mm; margin: 24px auto; background: white; box-shadow: 0 8px 40px rgba(0,0,0,.22); position: relative; }

        /* Table principale pour répétition en-tête/pied à l'impression */
        .doc-table { width: 100%; border-collapse: collapse; }
        .doc-thead td, .doc-tfoot td, .doc-tbody td { padding: 0; border: none; }

        .watermark { position: absolute; width: 380px; height: 380px; left: 50%; top: 50%; transform: translate(-50%, -50%); opacity: 0.05; pointer-events: none; z-index: 0; object-fit: contain; }

        .stripe { height: 5px; background: linear-gradient(90deg, ${color} 0%, ${color}88 100%); }

        /* HEADER */
        .header { display: flex; justify-content: space-between; align-items: flex-start; padding: 22px 24px 18px; border-bottom: 1px solid #eee; }
        .tagline { font-size: 22px; font-weight: 900; color: ${color}; letter-spacing: -.5px; margin-bottom: 12px; }
        .co-detail { font-size: 9.5px; color: #666; line-height: 1.75; }
        .logo { height: 52px; object-fit: contain; display: block; margin-bottom: 8px; }
        .logo-initials { font-size: 28px; font-weight: 900; color: ${color}; letter-spacing: -1px; margin-bottom: 4px; }
        .co-name { font-size: 12px; font-weight: 800; color: #111; }

        /* TITLE ROW */
        .title-row { display: flex; justify-content: space-between; align-items: flex-start; padding: 20px 24px 0; gap: 20px; }
        .bill-to-label { font-size: 8px; font-weight: 700; text-transform: uppercase; letter-spacing: 1px; color: #bbb; margin-bottom: 5px; }
        .bill-to-name { font-size: 16px; font-weight: 900; color: #111; }
        .bill-to-detail { font-size: 10px; color: #666; margin-top: 4px; line-height: 1.6; }
        .doc-info { text-align: right; flex-shrink: 0; }
        .doc-label-text { font-size: 9px; font-weight: 700; text-transform: uppercase; letter-spacing: 1.5px; color: #bbb; margin-bottom: 4px; }
        .doc-number { font-size: 30px; font-weight: 900; color: #111; letter-spacing: -1px; line-height: 1; }
        .doc-type-badge { display: inline-block; margin-top: 7px; padding: 4px 12px; border-radius: 20px; font-size: 10px; font-weight: 700; background: ${color}18; color: ${color}; }

        /* META BAR */
        .meta-bar { display: flex; margin: 18px 24px; border-radius: 8px; overflow: hidden; border: 1px solid #eee; background: #fafafa; }
        .meta-cell { flex: 1; padding: 11px 16px; border-right: 1px solid #eee; }
        .meta-cell:last-child { border-right: none; }
        .meta-cell label { display: block; font-size: 8px; font-weight: 700; text-transform: uppercase; letter-spacing: .8px; color: ${color}; margin-bottom: 5px; }
        .meta-cell span { font-size: 11.5px; font-weight: 700; color: #111; }

        /* PRODUCTS TABLE — scoped pour éviter conflit avec doc-table */
        .table-wrap { padding: 0 24px; }
        .products-table { width: 100%; border-collapse: collapse; font-size: 10.5px; }
        .products-table thead tr { background: ${color}; }
        .products-table thead th { padding: 10px 11px; text-align: left; font-size: 8.5px; font-weight: 700; text-transform: uppercase; letter-spacing: .5px; color: white; }
        .th-r { text-align: right; }
        .products-table tbody tr { border-bottom: 1px solid #d0d0d0; }
        .products-table tbody tr:nth-child(even) { background: #f5f5f5; }
        .products-table tbody tr:last-child { border-bottom: 2px solid #bbb; }
        .products-table tbody td { padding: 10px 11px; vertical-align: top; }
        .td-r { text-align: right; }
        .td-desc { font-weight: 600; color: #111; line-height: 1.45; }
        .td-muted { font-size: 9px; color: #999; margin-top: 2px; }

        /* TOTALS */
        .totals-wrap { display: flex; justify-content: flex-end; padding: 12px 24px 0; }
        .totals-table { width: 260px; font-size: 10.5px; border-collapse: collapse; }
        .totals-table td { padding: 5px 8px; color: #555; }
        .tot-ttc { font-weight: 800; font-size: 13px; color: #111 !important; border-top: 2px solid ${color}; }

        /* NOTES */
        .notes-box { margin: 14px 24px 0; border-left: 3px solid ${color}; background: ${colorLight}; padding: 10px 14px; font-size: 10px; color: #555; line-height: 1.65; border-radius: 0 6px 6px 0; }

        /* SIGNATURES BL */
        .sig-area { display: flex; justify-content: space-between; margin: 40px 24px 0; gap: 40px; }
        .sig-box { flex: 1; border-top: 1px solid #ccc; padding-top: 8px; font-size: 10px; color: #aaa; text-align: center; }

        /* BOTTOM */
        .bottom { display: flex; justify-content: space-between; align-items: flex-start; padding: 14px 24px 18px; gap: 24px; margin-top: 6px; }

        /* BANK */
        .bank-section { flex: 1; }
        .bank-section-title { font-size: 8px; font-weight: 700; text-transform: uppercase; letter-spacing: .9px; color: #888; margin-bottom: 8px; padding-bottom: 4px; border-bottom: 1px solid #eee; }
        .bank-currency-group { margin-bottom: 8px; }
        .bank-currency-group:last-child { margin-bottom: 0; }
        .bank-currency-label { font-size: 7.5px; font-weight: 700; color: white; background: ${color}; padding: 1px 7px; border-radius: 10px; display: inline-block; margin-bottom: 5px; }
        .bank-row { display: flex; gap: 8px; padding: 3px 0; font-size: 10px; align-items: baseline; border-bottom: 1px solid #f0f0f0; }
        .bank-inst { font-weight: 800; color: #111; min-width: 90px; }
        .bank-num { color: #111; font-family: 'Courier New', monospace; font-size: 10px; font-weight: 600; letter-spacing: 0.5px; }
        .bank-meta { font-size: 8.5px; color: #999; margin-top: 2px; padding-left: 2px; }

        /* CONDITIONS */
        .conditions-block { flex: 1; }
        .conditions-title { font-size: 8.5px; font-weight: 700; text-transform: uppercase; letter-spacing: .9px; color: #888; margin-bottom: 10px; padding-bottom: 6px; border-bottom: 1px solid #eee; }
        .cond-item { font-size: 10px; color: #555; line-height: 1.7; margin-bottom: 4px; }
        .cond-label { font-weight: 700; color: #333; }

        /* T&C */
        .tc-section { margin: 18px 24px 0; }
        .tc-header { background: #4a6580; padding: 7px 14px; text-align: center; }
        .tc-header-text { color: white; font-size: 10px; font-weight: 700; text-decoration: underline; letter-spacing: 1px; }
        .tc-body { border: 1px solid #d0d0d0; border-top: none; padding: 10px 14px; display: flex; flex-wrap: wrap; gap: 4px 24px; }
        .tc-item { font-size: 9.5px; color: #444; line-height: 1.7; width: calc(50% - 12px); }
        .tc-bullet { color: #4a6580; font-weight: 700; margin-right: 4px; }
        .tc-label { font-weight: 700; color: #222; }

        /* FOOTER */
        .footer-bar { background: ${color}; padding: 11px 24px; display: flex; justify-content: center; align-items: center; gap: 0; flex-wrap: wrap; }
        .footer-item { display: flex; align-items: center; gap: 5px; color: rgba(255,255,255,.9); font-size: 9.5px; padding: 0 14px; }
        .footer-item strong { color: white; }
        .footer-divider { width: 1px; height: 18px; background: rgba(255,255,255,.25); }

        @media print {
          html, body { background: white; }
          .no-print { display: none !important; }
          @page { size: A4 portrait; margin: 0; }
          .page { margin: 0 !important; box-shadow: none !important; width: 210mm; }
          .bottom { break-inside: avoid; page-break-inside: avoid; }
          .bank-section { break-inside: avoid; page-break-inside: avoid; }
          .bank-currency-group { break-inside: avoid; page-break-inside: avoid; }
          .totals-wrap { break-inside: avoid; page-break-inside: avoid; }
          .footer-bar { break-before: avoid; page-break-before: avoid; break-inside: avoid; page-break-inside: avoid; }
        }
      `}</style>

      <div className="no-print">
        <button className="btn btn-secondary" onClick={() => window.close()}>✕ Fermer</button>
        <button className="btn btn-secondary" onClick={() => setShowImages(v => !v)}>
          {showImages ? "🚫 Masquer images" : "🖼 Afficher images"}
        </button>
        <a className="btn btn-primary" href={`/api/devis/${id}/pdf${docType === "bon-livraison" ? "?type=bon-livraison" : ""}${showImages ? "" : (docType === "bon-livraison" ? "&" : "?") + "images=0"}`} download={`${docLabel} - ${number}.pdf`}>
          ⬇ Télécharger PDF
        </a>
      </div>

      <div className="page">
        {logoUrl && <img src={logoUrl} alt="" className="watermark" />}

        {/* table externe : thead/tfoot se répètent automatiquement à l'impression */}
        <table className="doc-table">
          <thead className="doc-thead">
            <tr><td>
              <div className="stripe" />
              <div className="header">
                <div>
                  {logoUrl
                    ? <img src={logoUrl} alt={companyName} className="logo" />
                    : <div className="logo-initials">{companyName.split(" ").map((w: string) => w[0]).join("").slice(0, 3)}</div>
                  }
                  <div className="co-name">{companyName}</div>
                  <div className="co-detail">
                    {addr1}{addr2 ? `, ${addr2}` : ""}<br />
                    {city}
                  </div>
                </div>
                <div className="tagline">{tagline}</div>
              </div>
            </td></tr>
          </thead>

          <tbody className="doc-tbody">
            <tr><td>

              {/* TITLE ROW */}
              <div className="title-row">
                <div>
                  <div className="bill-to-label">Adressé à</div>
                  <div className="bill-to-name">{accountName}</div>
                  {accountCountry && <div className="bill-to-detail">{accountCountry}</div>}
                  {accountNif && <div className="bill-to-detail">NIF : {accountNif}</div>}
                </div>
                <div className="doc-info">
                  <div className="doc-label-text">{docLabel}</div>
                  <div className="doc-number">{number}</div>
                  <div><span className="doc-type-badge">{docLabel}</span></div>
                </div>
              </div>

              {/* META BAR */}
              <div className="meta-bar">
                <div className="meta-cell"><label>Date</label><span>{formatDate(createdAt, locale)}</span></div>
                {validUntil && <div className="meta-cell"><label>Valide jusqu&apos;au</label><span>{formatDate(validUntil, locale)}</span></div>}
                {salespersonName && <div className="meta-cell"><label>Vendeur</label><span>{salespersonName}</span></div>}
                <div className="meta-cell"><label>Devise</label><span>{currency}</span></div>
              </div>

              {/* PRODUCTS TABLE */}
              <div className="table-wrap">
                {docType !== "bon-livraison" ? (
                  <table className="products-table">
                    <thead>
                      <tr>
                        <th style={{ width: "40%" }}>Description</th>
                        <th className="th-r" style={{ width: "13%" }}>Unité</th>
                        <th className="th-r" style={{ width: "10%" }}>Qté</th>
                        <th className="th-r" style={{ width: "18%" }}>Prix unitaire</th>
                        {tvaRate > 0 && <th className="th-r" style={{ width: "8%" }}>TVA</th>}
                        <th className="th-r" style={{ width: tvaRate > 0 ? "11%" : "19%" }}>Montant</th>
                      </tr>
                    </thead>
                    <tbody>
                      {printedLines.map(l => {
                        if (isComment(l)) return (
                          <tr key={l.id}>
                            <td colSpan={tvaRate > 0 ? 6 : 5} style={{ fontStyle: "italic", color: "#555", whiteSpace: "pre-line" }}>{l.description}</td>
                          </tr>
                        )
                        const sub = l.quantity * l.unit_price * (1 - (l.discount ?? 0) / 100)
                        const lineTva = l.tva_rate ?? tvaRate
                        return (
                          <tr key={l.id}>
                            <td>
                              <div style={{ display: "flex", alignItems: "flex-start", gap: "8px" }}>
                                {showImages && l.image_url && (
                                  <img src={l.image_url} alt="" style={{ width: "36px", height: "36px", objectFit: "cover", borderRadius: "4px", flexShrink: 0 }} />
                                )}
                                <div>
                                  <div className="td-desc">{l.description}</div>
                                  {l.discount > 0 && <div className="td-muted">Remise {l.discount}%</div>}
                                </div>
                              </div>
                            </td>
                            <td className="td-r" style={{ fontSize: "9.5px", color: "#555" }}>{l.unit_label ?? "-"}</td>
                            <td className="td-r">{fmt(l.quantity, 2)}</td>
                            <td className="td-r">{fmtAmt(l.unit_price, currency)} {cur}</td>
                            {tvaRate > 0 && <td className="td-r" style={{ fontSize: "9px", color: "#999" }}>{lineTva > 0 ? `${lineTva}%` : "-"}</td>}
                            <td className="td-r" style={{ fontWeight: 700 }}>{fmtAmt(sub, currency)} {cur}</td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                ) : (
                  <table className="products-table">
                    <thead>
                      <tr>
                        <th style={{ width: "55%" }}>Description</th>
                        <th className="th-r" style={{ width: "20%" }}>Quantité</th>
                        <th style={{ width: "25%" }}>Observations</th>
                      </tr>
                    </thead>
                    <tbody>
                      {printedLines.map(l => isComment(l) ? (
                        <tr key={l.id}>
                          <td colSpan={3} style={{ fontStyle: "italic", color: "#555", whiteSpace: "pre-line" }}>{l.description}</td>
                        </tr>
                      ) : (
                        <tr key={l.id}>
                          <td><div className="td-desc">{l.description}</div></td>
                          <td className="td-r">{fmt(l.quantity, 2)} U</td>
                          <td></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>

              {/* TOTALS */}
              {docType !== "bon-livraison" && (
                <div className="totals-wrap">
                  <table className="totals-table">
                    <tbody>
                      <tr>
                        <td>Montant hors taxes</td>
                        <td style={{ textAlign: "right" }}>{fmtAmt(totalHT, currency)} {cur}</td>
                      </tr>
                      {tvaAmt > 0 && (
                        <tr>
                          <td>TVA {tvaRate}%</td>
                          <td style={{ textAlign: "right" }}>{fmtAmt(tvaAmt, currency)} {cur}</td>
                        </tr>
                      )}
                      <tr>
                        <td className="tot-ttc">Total</td>
                        <td className="tot-ttc" style={{ textAlign: "right" }}>{fmtAmt(totalTTC, currency)} {cur}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              )}

              {notes && <div className="notes-box">{notes}</div>}

              {docType === "bon-livraison" && (
                <div className="sig-area">
                  <div className="sig-box">Signature livreur<br /><br /><br /></div>
                  <div className="sig-box">Signature client<br /><br /><br /></div>
                </div>
              )}

              {/* BOTTOM: BANK + CONDITIONS */}
              <div className="bottom">
                {docType !== "bon-livraison" && (
                  <div className="bank-section">
                    <div className="bank-section-title">Coordonnées bancaires</div>
                    {Array.from(new Set(BANK_ACCOUNTS.map(a => a.currency))).map(c => (
                      <div className="bank-currency-group" key={c}>
                        <div className="bank-currency-label">{c}</div>
                        {BANK_ACCOUNTS.filter(a => a.currency === c).map((acc, i) => (
                          <div className="bank-row" key={i}>
                            <span className="bank-inst">{shortDash(acc.institution)}</span>
                            <span className="bank-num">{acc.account_number}</span>
                            {(acc.swift || acc.iban) && (
                              <span className="bank-meta" style={{ display: "inline", marginLeft: 8 }}>
                                {acc.swift && <>SWIFT : {acc.swift}</>}
                                {acc.swift && acc.iban && "  ·  "}
                                {acc.iban && <>IBAN : {acc.iban}</>}
                              </span>
                            )}
                          </div>
                        ))}
                      </div>
                    ))}
                    {bankMeta.tva_key && <div className="bank-meta">Clé TVA : {bankMeta.tva_key}</div>}
                  </div>
                )}
                {(deliveryAddress || paymentTerms) && (
                  <div className="conditions-block">
                    <div className="conditions-title">Conditions</div>
                    {deliveryAddress && <div className="cond-item"><span className="cond-label">Livraison : </span>{deliveryAddress}</div>}
                    {paymentTerms && <div className="cond-item"><span className="cond-label">Paiement : </span>{paymentTerms}</div>}
                  </div>
                )}
              </div>

              {docType !== "bon-livraison" && (() => {
                // REG-09: the conditions entered on the quote (defaults only when none was entered) + its general conditions
                const rows = termRows(termsConditions)
                const general = (generalConditions ?? "").trim()
                if (!rows.length && !general) return null
                return (
                  <div className="tc-section">
                    <div className="tc-header">
                      <span className="tc-header-text">TERMS &amp; CONDITIONS</span>
                    </div>
                    <div className="tc-body">
                      {rows.map(r => (
                        <div key={r.label} className="tc-item">
                          <span className="tc-bullet">•</span>
                          <span className="tc-label">{r.label}:</span> {r.value}
                        </div>
                      ))}
                      {general && (
                        <div className="tc-item" style={{ marginTop: rows.length ? 8 : 0, whiteSpace: "pre-line" }} data-testid="general-conditions">
                          <div className="tc-label">Conditions générales :</div><div>{general}</div>
                        </div>
                      )}
                    </div>
                  </div>
                )
              })()}

              <div className="footer-bar">
                {phone && <div className="footer-item"><span>📞</span><strong>{phone}</strong></div>}
                {phone && email && <div className="footer-divider" />}
                {email && <div className="footer-item"><span>✉</span><strong>{email}</strong></div>}
                {(phone || email) && website && <div className="footer-divider" />}
                {website && <div className="footer-item"><span>🌐</span><strong>{website}</strong></div>}
                {website && nif && <div className="footer-divider" />}
                {nif && <div className="footer-item"><span style={{ opacity: .65, fontSize: "8.5px" }}>NIF</span><strong>{nif}</strong></div>}
              </div>

            </td></tr>
          </tbody>
        </table>
      </div>
    </>
  )
}
