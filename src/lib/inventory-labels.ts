// Words of the counts and of the adjustments, the same on every screen and on the PV
export const SESSION_KIND: Record<string, string> = { mensuel: "Inventaire mensuel", intermediaire: "Inventaire intermédiaire", ajustement: "Ajustement" }
export const SESSION_STATUS: Record<string, { label: string; cls: string }> = {
  comptage: { label: "Comptage en cours", cls: "bg-blue-50 text-blue-700" }, a_valider: { label: "À valider", cls: "bg-amber-50 text-amber-800" },
  valide: { label: "Validé", cls: "bg-emerald-50 text-emerald-700" }, annule: { label: "Annulé", cls: "bg-gray-100 text-gray-500" },
}
/** An adjustment that did not go through was refused, a count was cancelled */
export const sessionStatus = (kind: string, status: string) => kind === "ajustement" && status === "annule" ? { label: "Refusé", cls: "bg-gray-100 text-gray-500" } : SESSION_STATUS[status] ?? { label: status, cls: "" }
export const signed = (n: number) => `${n > 0 ? "+" : ""}${n.toLocaleString("fr", { maximumFractionDigits: 3 })}`
