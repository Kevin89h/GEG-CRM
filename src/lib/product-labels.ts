// Words shown for the type and the packaging of a sheet
export const TYPE_LABEL: Record<string, string> = {
  storable: "Marchandise", consumable: "Consommable", service: "Service", discount: "Remise",
}
/** Physical article: it has a brand and a packaging */
export const isGoods = (type: string | null | undefined) => !["service", "discount"].includes(type ?? "storable")
/** Followed in stock: goods only. « Consommable : article consommé, non suivi en stock » (rule of 10/11/2026, recalled by GEG 31/12/2026) */
export const isStocked = (type: string | null | undefined) => (type ?? "storable") === "storable"

/** Label of an article that is not followed in stock, on purchases and deliveries (a line without a sheet is never followed either) */
export const offStockLabel = (productId: string | null | undefined, type: string | null | undefined) =>
  !productId ? "Ligne sans fiche produit" : type === "consumable" ? "Consommable" : type === "discount" ? "Remise" : "Prestation"

/** One sheet = one packaging (GEG 29/12/2026): 10 drums of 20 L are 10 units of the packaging « 20 L ». */
export const receivedIn = (packaging: string | null | undefined, goods = true) => (goods && packaging ? `reçus (${packaging})` : "unités reçues")
const plain = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, "")
/** Unit of measure of an older sheet that contradicts its packaging (« 1 L » on a 20 L drum). Shown, never converted. */
export function unitMismatch(packaging: string | null | undefined, unit: string | null | undefined): boolean {
  return !!packaging && !!unit && plain(unit) !== "unite" && plain(unit) !== plain(packaging)
}

/** Packaging of a sheet: from the referential, an older value still to confirm by a person, or never entered */
export type PackagingState = "ok" | "a_confirmer" | "absent" | "sans"
export const PACKAGING_STATE: Record<PackagingState, string> = { ok: "Validé", a_confirmer: "À confirmer", absent: "À renseigner", sans: "Sans objet" }
export const packagingState = (type: string | null | undefined, kind: string | null | undefined, packaging: string | null | undefined, unit: string | null | undefined): PackagingState =>
  !isGoods(type) ? "sans" : kind ? "ok" : packaging || (unit && plain(unit) !== "unite") ? "a_confirmer" : "absent"

// Same wording in the creation form and on the product sheet (GEG 31/12/2026). The example is only a placeholder: never a value.
export const DESCRIPTION_HINT = "Facultative : seulement si elle apporte une précision utile"
export const DESCRIPTION_EXAMPLE = "Ex. : Huile moteur pour véhicules lourds"
