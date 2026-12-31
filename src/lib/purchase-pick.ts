// Lists offered by the purchase entry form (server only): goods, consumables and services that can be bought, active suppliers.
import { createCompanyClient } from "@/lib/company"
import { fetchAll } from "@/lib/fetch-all"
import { isStocked } from "@/lib/product-labels"
import type { PickProduct } from "@/components/purchase/ProductSelect"
import { loadTaxParams } from "@/lib/purchase-server"
import type { TaxParam } from "@/lib/purchase"
import type { FormSupplier } from "@/components/purchase/PurchaseForm"

export async function purchaseLists(): Promise<{ products: PickProduct[]; suppliers: FormSupplier[]; taxParams: TaxParam[]; schema: string; today: string }> {
  const { db, schema } = await createCompanyClient()
  const [p, s, taxParams] = await Promise.all([
    fetchAll<{ id: string; name: string; product_code: string | null; reference: string | null; brand: string | null; packaging: string | null; packaging_other: string | null; packaging_status: string | null; product_type: string | null; can_be_purchased: boolean | null }>(
      () => db.from("products").select("id, name, product_code, reference, brand, packaging, packaging_other, packaging_status, product_type, can_be_purchased").eq("is_active", true).order("name").order("id")),
    fetchAll<{ id: string; name: string; currency: string | null; payment_terms: string | null }>(() => db.from("suppliers").select("id, name, currency, payment_terms").eq("is_active", true).order("name").order("id")),
    loadTaxParams(db),
  ])
  return {
    schema, taxParams, today: new Date().toISOString().slice(0, 10),
    products: p.filter(x => x.can_be_purchased !== false && x.product_type !== "discount" && x.packaging_status !== "a_valider")
      .map(x => ({ id: x.id, name: x.name, code: x.product_code, reference: x.reference, brand: x.brand, packaging: x.packaging === "Autre" ? x.packaging_other : x.packaging, service: !isStocked(x.product_type), type: x.product_type })),
    suppliers: s.map(x => ({ id: x.id, name: x.name, currency: x.currency ?? "GNF", payment_terms: x.payment_terms })),
  }
}
