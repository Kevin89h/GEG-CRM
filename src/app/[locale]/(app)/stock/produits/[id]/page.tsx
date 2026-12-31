import { notFound } from "next/navigation"
import { createCompanyClient } from "@/lib/company"
import { createAdminClient } from "@/lib/supabase/admin"
import { getAccess, hasPermission, requireSchemaPage } from "@/lib/access"
import { MANAGER_ROLES, loadLists, loadPackagings } from "@/lib/catalog-identity"
import { fetchAll } from "@/lib/fetch-all"
import { depotLabel, labelDepots } from "@/lib/depots"
import { loadAvailability } from "@/lib/stock-availability"
import { loadRegistry } from "@/lib/stock-registry"
import { lastPurchases } from "@/lib/stock-prices"
import { isStocked } from "@/lib/product-labels"
import { shortDash } from "@/lib/utils"
import ProductDetailClient, { type ProductProps, type ProductSheet } from "./ProductDetailClient"

// Sheet of a product of the ACTIVE company: an id of the other company is "not found" (D-C). Purchase price and
// internal references: "produits.prix_achat"; cost, value and cost history: "stock.valeur" (AR-16, not even read without it).
export default async function ProductDetailPage({ params, searchParams }: { params: Promise<{ locale: string; id: string }>; searchParams: Promise<{ onglet?: string; depot?: string }> }) {
  const [{ locale, id }, sp] = await Promise.all([params, searchParams])
  const { db, schema } = await createCompanyClient()
  await requireSchemaPage(schema)
  const [seeBuy, seeValue, access] = await Promise.all([hasPermission("produits.prix_achat"), hasPermission("stock.valeur"), getAccess()])
  const { data: product } = /^[0-9a-f-]{36}$/i.test(id) ? await db.from("products").select("*, category:product_categories(id, name), unit:units!products_unit_id_fkey(id, name, kind)").eq("id", id).maybeSingle() : { data: null }
  if (!product) notFound()

  type F = { id: string; product_code: string | null; name: string; merged_at: string | null }
  const [{ data: subcategory }, { data: keptBy }, { data: former }] = await Promise.all([
    product.subcategory_id ? db.from("product_categories").select("id, name").eq("id", product.subcategory_id).maybeSingle() : { data: null },
    product.merged_into ? db.from("products").select("id, product_code, name").eq("id", product.merged_into).maybeSingle() : { data: null },
    db.from("products").select("id, product_code, name, merged_at").eq("merged_into", id).order("merged_at"),
  ])
  type H = { at: string; doc_type: string | null; doc_id: string | null; move_id: string | null; quantity: number; unit_cost: number | null; provisional: boolean | null; qty_after: number | null; cump_after: number | null; note: string | null }
  const [availability, registry, warehouses, lists, packagings, { data: documents }, last, valuation, history, company, { data: usages, error: usagesError }, { data: running, error: runningError }] = await Promise.all([
    loadAvailability(db, id), loadRegistry(db, { locale, productId: id, seeValue }),
    fetchAll<{ id: string; name: string; kind: string; is_active: boolean }>(() => db.from("warehouses").select("id, name, kind, is_active").order("name").order("id")),
    loadLists(db), loadPackagings(db),
    db.from("product_documents").select("id, type, name, url, file_size, created_at").eq("product_id", id).order("created_at", { ascending: false }),
    seeBuy ? lastPurchases(db, id) : null,
    seeValue ? db.from("stock_valuation").select("quantity, quantity_valued, unit_cost").eq("product_id", id).maybeSingle() : { data: null },
    seeValue ? fetchAll<H>(() => db.from("stock_cost_history").select("id, at, doc_type, doc_id, move_id, quantity, unit_cost, provisional, qty_after, cump_after, note").eq("product_id", id).order("at").order("id")) : [],
    createAdminClient().from("companies").select("currency").eq("schema_name", schema).maybeSingle(),
    db.rpc("produit_usages", { p_product: id }), db.rpc("produit_operations_en_cours", { p_product: id }),
  ])
  if (usagesError || runningError) throw new Error((usagesError ?? runningError)!.message)
  const v = valuation.data as { quantity: number; quantity_valued: number; unit_cost: number | null } | null
  const move = new Map(registry.map(r => [r.id, r]))
  const props: ProductProps = {
    locale, schema, currency: (company.data?.currency as string) ?? "GNF",
    product: (seeBuy ? { ...product, subcategory } : { ...product, subcategory, buy_price: null, buy_price_currency: null, sku: null, internal_notes: null }) as ProductSheet,
    availability, registry, lists, packagings, documents: documents ?? [], warehouses: labelDepots(warehouses),
    neverUsed: !Object.keys(usages ?? {}).length, blockers: ((running ?? []) as { label: string; quantity: number }[]).map(b => `${b.label.replace(/« (.+) »/, (_, n) => `« ${shortDash(depotLabel(n))} »`)} : ${Number(b.quantity).toLocaleString("fr")}`),
    keptBy: keptBy as F | null, former: (former ?? []) as F[],
    canValidatePackaging: MANAGER_ROLES.includes(access?.role ?? ""),
    last: last?.get(id) ?? null,
    valuation: seeValue && isStocked(product.product_type) ? {
      none: !Number(v?.quantity ?? 0) && !availability.totals.transit && availability.depots.every(d => !d.quantity),
      quantity: Number(v?.quantity ?? availability.totals.physique), valued: Number(v?.quantity_valued ?? 0), cump: v?.unit_cost == null ? null : Number(v.unit_cost),
      history: history.map(h => { const m = move.get(h.move_id ?? ""); return { at: h.at, reference: m?.reference ?? null, href: m?.docHref ?? null, type: m?.type ?? null, reception: h.doc_type === "reception", depot: m?.depot ?? null, quantity: Number(h.quantity), unitCost: h.unit_cost == null ? null : Number(h.unit_cost), provisional: !!h.provisional, qtyAfter: h.qty_after == null ? null : Number(h.qty_after), cumpAfter: h.cump_after == null ? null : Number(h.cump_after), note: h.note } }),
    } : null,
    initialTab: sp.onglet ?? "general", initialDepot: sp.depot ?? "",
  }
  return <ProductDetailClient {...props} />
}
