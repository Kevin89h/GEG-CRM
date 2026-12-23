// Words shown for the type and the packaging of a sheet (same closed lists as src/lib/catalog-identity.ts)
export const PACKAGING_OPTIONS = ["1 L", "4 L", "5 L", "20 L", "200 L", "208 L", "Autre"]
export const TYPE_LABEL: Record<string, string> = {
  storable: "Marchandise (suivie en stock)", consumable: "Consommable (suivi en stock)", service: "Prestation (sans stock)", discount: "Remise (sans stock)",
}
export const isGoods = (type: string | null | undefined) => !["service", "discount"].includes(type ?? "storable")
