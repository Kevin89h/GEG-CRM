// Words shown for the type and the packaging of a sheet (same closed lists as src/lib/catalog-identity.ts)
export const PACKAGING_OPTIONS = ["1 L", "4 L", "5 L", "20 L", "200 L", "208 L", "Autre"]
export const TYPE_LABEL: Record<string, string> = {
  storable: "Marchandise (suivie en stock)", consumable: "Consommable (suivi en stock)", service: "Prestation (sans stock)", discount: "Remise (sans stock)",
}
export const isGoods = (type: string | null | undefined) => !["service", "discount"].includes(type ?? "storable")

/** One sheet = one packaging (GEG 29/12/2026): 10 drums of 20 L are 10 units of the packaging « 20 L ». */
export const receivedIn = (packaging: string | null | undefined, goods = true) => (goods && packaging ? `conditionnements de ${packaging} reçus` : "unités reçues")
const plain = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, "")
/** Unit of measure of an older sheet that contradicts its packaging (« 1 L » on a 20 L drum). Shown, never converted. */
export function unitMismatch(packaging: string | null | undefined, unit: string | null | undefined): boolean {
  return !!packaging && !!unit && plain(unit) !== "unite" && plain(unit) !== plain(packaging)
}
