"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { ArrowDownToLine, ArrowUpFromLine, ArrowLeftRight, SlidersHorizontal, AlertTriangle, Skull, Trash2, ArrowLeft } from "lucide-react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { Button } from "@/components/ui/Button"
import { Input } from "@/components/ui/Input"
import { Select } from "@/components/ui/Select"
import { Modal } from "@/components/ui/Modal"
import { getCompanyClientBrowser } from "@/lib/supabase/company-client-browser"
import type { Warehouse } from "@/types"
import { usePerms } from "@/components/PermissionsProvider"

interface ProductOption {
  id: string
  name: string
  reference: string | null
  unit: { name: string } | null
}

interface StockLevel {
  product_id: string
  warehouse_id: string
  quantity: number
}

interface Props {
  warehouses: Warehouse[]
  products: ProductOption[]
  stockLevels: StockLevel[]
  initialType?: string
  initialProductId?: string
  locale: string
}

type MoveType = "in" | "out" | "transfer" | "adjustment" | "damaged" | "lost" | "destroyed"

// Chantier stock (03/12/2026) : seules l'entrée et la sortie manuelles motivées restent ici. Les transferts (bon de
// transfert en deux étapes), les ajustements (inventaire validé), la casse et le rebut (PV validé par un Admin) ont
// leurs propres documents : la base refuse ces types en mouvement manuel.
const VALID_TYPES: MoveType[] = ["in", "out"]
const OTHER_FLOWS: { label: string; description: string; href: string }[] = [
  { label: "Transfert entre dépôts", description: "Bon de transfert : départ, puis réception au dépôt d'arrivée", href: "stock/operations?onglet=transferts" },
  { label: "Inventaire / ajustement", description: "Session d'inventaire, validée par un autre Admin", href: "stock/inventaire" },
  { label: "Casse, perte, rebut", description: "PV de mise au rebut validé par un Admin", href: "stock/operations?onglet=rebut" },
  { label: "Consommation interne", description: "Bon de sortie interne (véhicule, équipement, service)", href: "stock/operations?onglet=consommations" },
]

export default function NouveauMouvementClient({ warehouses, products, stockLevels, initialType, initialProductId, locale }: Props) {
  const router = useRouter()
  const t = useTranslations("mouvements")
  // Display only (D2): the page is reserved to "stock.mouvement_manuel", the API checks it again;
  // E5: the product reference is commercial, visible to everyone
  const { can } = usePerms()
  const canSave = can("stock.mouvement_manuel")

  const typeConfig: Record<MoveType, { label: string; icon: React.ElementType; color: string; description: string; needsFrom: boolean; needsTo: boolean }> = {
    in: {
      label: t("typeInLabel"), icon: ArrowDownToLine,
      color: "border-emerald-500 bg-emerald-50 text-emerald-700",
      description: t("typeInDescription"),
      needsFrom: false, needsTo: true,
    },
    out: {
      label: t("typeOutLabel"), icon: ArrowUpFromLine,
      color: "border-red-400 bg-red-50 text-red-700",
      description: t("typeOutDescription"),
      needsFrom: true, needsTo: false,
    },
    transfer: {
      label: t("typeTransferLabel"), icon: ArrowLeftRight,
      color: "border-blue-500 bg-blue-50 text-blue-700",
      description: t("typeTransferDescription"),
      needsFrom: true, needsTo: true,
    },
    adjustment: {
      label: t("typeAdjustmentLabel"), icon: SlidersHorizontal,
      color: "border-amber-400 bg-amber-50 text-amber-700",
      description: t("typeAdjustmentDescription"),
      needsFrom: false, needsTo: true,
    },
    damaged: {
      label: t("typeDamagedLabel"), icon: AlertTriangle,
      color: "border-yellow-500 bg-yellow-50 text-yellow-700",
      description: t("typeDamagedDescription"),
      needsFrom: true, needsTo: false,
    },
    lost: {
      label: t("typeLostLabel"), icon: Skull,
      color: "border-red-500 bg-red-50 text-red-700",
      description: t("typeLostDescription"),
      needsFrom: true, needsTo: false,
    },
    destroyed: {
      label: t("typeDestroyedLabel"), icon: Trash2,
      color: "border-gray-500 bg-gray-50 text-gray-700",
      description: t("typeDestroyedDescription"),
      needsFrom: true, needsTo: false,
    },
  }

  const MOTIFS: Record<"damaged" | "lost" | "destroyed", string[]> = {
    damaged: ["Chute", "Eau/humidité", "Accident manutention", "Détérioration transport", "Autre"],
    lost: ["Vol", "Perte inventaire", "Erreur comptage", "Autre"],
    destroyed: ["Périmé/expiré", "Non conforme", "Défaut qualité", "Autre"],
  }

  const LOSS_TYPES: MoveType[] = ["damaged", "lost", "destroyed"]

  const [type, setType] = useState<MoveType>(
    (VALID_TYPES.includes(initialType as MoveType) ? initialType : "in") as MoveType
  )
  const [form, setForm] = useState({
    product_id: initialProductId ?? products[0]?.id ?? "",
    from_warehouse_id: "",
    to_warehouse_id: warehouses[0]?.id ?? "",
    quantity: "",
    note: "",
    motif: "",
    valeur_unitaire: "",
  })
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [confirmOpen, setConfirmOpen] = useState(false)

  const cfg = typeConfig[type]
  const selectedProduct = products.find(p => p.id === form.product_id)

  function getStockForProduct(productId: string): { warehouseId: string; warehouseName: string; quantity: number }[] {
    return stockLevels
      .filter(s => s.product_id === productId && s.quantity > 0)
      .map(s => ({
        warehouseId: s.warehouse_id,
        warehouseName: warehouses.find(w => w.id === s.warehouse_id)?.name ?? s.warehouse_id,
        quantity: s.quantity,
      }))
      .sort((a, b) => b.quantity - a.quantity)
  }

  const productStockLines = form.product_id ? getStockForProduct(form.product_id) : []
  const totalStock = productStockLines.reduce((s, l) => s + l.quantity, 0)

  function set(key: keyof typeof form, value: string) {
    setForm(f => ({ ...f, [key]: value }))
  }

  const isLossType = LOSS_TYPES.includes(type as "damaged" | "lost" | "destroyed")

  function buildNotes(): string | null {
    if (isLossType) {
      const payload: Record<string, unknown> = { motif: form.motif }
      if (form.valeur_unitaire !== "") payload.valeur_unitaire = parseFloat(form.valeur_unitaire)
      if (form.note) payload.commentaire = form.note
      return JSON.stringify(payload)
    }
    return form.note || null
  }

  function handleSave() {
    if (!form.product_id || form.quantity === "") return
    if (cfg.needsFrom && !form.from_warehouse_id) return
    if (cfg.needsTo && !form.to_warehouse_id) return
    if (isLossType && !form.motif) {
      setError("Le motif est obligatoire")
      return
    }

    const qty = parseFloat(form.quantity)
    if (isNaN(qty) || qty < 0) {
      setError("La quantité ne peut pas être négative")
      return
    }
    if (type !== "adjustment" && qty <= 0) {
      setError("La quantité doit être supérieure à 0")
      return
    }
    setError(null)
    setConfirmOpen(true)
  }

  async function doSave() {
    setConfirmOpen(false)
    const qty = parseFloat(form.quantity)

    const { supabase } = getCompanyClientBrowser()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) { setError(t("errorNotAuthenticated")); return }

    setSaving(true)
    setError(null)

    const res = await fetch("/api/stock/mouvement", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        type,
        product_id: form.product_id,
        quantity: qty,
        notes: buildNotes(),
        from_warehouse_id: cfg.needsFrom ? form.from_warehouse_id : null,
        to_warehouse_id: cfg.needsTo ? form.to_warehouse_id : null,
        user_id: user.id,
      }),
    })
    const json = await res.json()
    if (!res.ok) {
      setError(json.error ?? "Erreur lors de l'enregistrement")
      setSaving(false)
      return
    }

    router.push(`/${locale}/stock`)
    router.refresh()
  }

  const isValid = form.product_id && (form.quantity !== "" && !isNaN(parseFloat(form.quantity)) && parseFloat(form.quantity) >= 0) &&
    (!cfg.needsFrom || form.from_warehouse_id) &&
    (!cfg.needsTo || form.to_warehouse_id) &&
    (type !== "transfer" || form.from_warehouse_id !== form.to_warehouse_id) &&
    (!isLossType || !!form.motif)

  return (
    <div className="max-w-2xl mx-auto">
      <Link href={`/${locale}/stock`} className="inline-flex items-center gap-1.5 text-sm text-gray-500 hover:text-gray-800 mb-4 transition-colors">
        <ArrowLeft className="w-4 h-4" /> {t("backToStock")}
      </Link>
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-gray-900">
          {isLossType ? "Enregistrer une perte / casse / rebut" : t("pageTitle")}
        </h1>
        <p className="text-gray-500 text-sm mt-0.5">{t("pageSubtitle")}</p>
      </div>

      {/* Type selector — 2 columns grid */}
      <div className="grid grid-cols-2 gap-3 mb-6">
        {VALID_TYPES.map(key => {
          const c = typeConfig[key]
          const Icon = c.icon
          const active = type === key
          return (
            <button
              key={key}
              onClick={() => {
                setType(key)
                // Reset warehouse fields when switching needsFrom/needsTo
                setForm(f => ({
                  ...f,
                  from_warehouse_id: "",
                  to_warehouse_id: typeConfig[key].needsTo ? (warehouses[0]?.id ?? "") : "",
                }))
              }}
              className={`flex items-start gap-3 p-4 rounded-xl border-2 transition text-left ${
                active ? c.color : "border-gray-200 bg-white text-gray-600 hover:bg-gray-50"
              }`}
            >
              <Icon className="w-5 h-5 mt-0.5 flex-shrink-0" />
              <div>
                <p className="font-semibold text-sm">{c.label}</p>
                <p className="text-xs mt-0.5 opacity-70">{c.description}</p>
              </div>
            </button>
          )
        })}
      </div>
      <div className="grid grid-cols-2 gap-3 mb-6">
        {OTHER_FLOWS.map(f => (
          <a key={f.href} href={`/${locale}/${f.href}`} className="p-3 rounded-xl border border-dashed border-gray-200 text-left hover:bg-gray-50">
            <p className="font-medium text-sm text-gray-700">{f.label} →</p>
            <p className="text-xs text-gray-500 mt-0.5">{f.description}</p>
          </a>
        ))}
      </div>

      {/* Form */}
      <div className="bg-white rounded-xl border border-gray-100 shadow-sm p-6 space-y-4">
        <Select
          label={t("labelProduct")}
          value={form.product_id}
          onChange={e => set("product_id", e.target.value)}
          options={products.map(p => ({
            value: p.id,
            label: p.reference ? `${p.name} (${p.reference})` : p.name,
          }))}
        />

        {form.product_id && (
          <div className="rounded-lg bg-gray-50 border border-gray-200 px-4 py-3 text-sm">
            <div className="flex items-center justify-between mb-1">
              <span className="font-medium text-gray-700">Stock actuel</span>
              <span className={`font-bold ${totalStock === 0 ? "text-red-600" : "text-gray-900"}`}>
                {totalStock.toLocaleString("fr")} {selectedProduct?.unit?.name ?? ""}
              </span>
            </div>
            {productStockLines.length === 0 ? (
              <p className="text-xs text-red-500">Aucun stock disponible</p>
            ) : (
              <div className="space-y-0.5 mt-1">
                {productStockLines.map(l => (
                  <div key={l.warehouseId} className="flex justify-between text-xs text-gray-500">
                    <span>{l.warehouseName}</span>
                    <span className="font-medium text-gray-700">{l.quantity.toLocaleString("fr")} {selectedProduct?.unit?.name ?? ""}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        <Input
          label={type === "adjustment"
            ? `Nouvelle valeur absolue${selectedProduct?.unit ? ` (${selectedProduct.unit.name})` : ""}`
            : `${t("labelQuantity")}${selectedProduct?.unit ? ` (${selectedProduct.unit.name})` : ""}`}
          type="number"
          min="0"
          step="any"
          value={form.quantity}
          onChange={e => set("quantity", e.target.value)}
          placeholder="0"
        />

        {cfg.needsFrom && (
          <Select
            label={type === "transfer" ? t("labelSiteSource") : t("labelStorageSite")}
            value={form.from_warehouse_id}
            onChange={e => set("from_warehouse_id", e.target.value)}
            options={[
              { value: "", label: t("chooseSite") },
              ...warehouses.map(w => ({ value: w.id, label: w.city ? `${w.name} — ${w.city}` : w.name })),
            ]}
          />
        )}

        {cfg.needsTo && (
          <Select
            label={type === "transfer" ? t("labelSiteDestination") : t("labelStorageSite")}
            value={form.to_warehouse_id}
            onChange={e => set("to_warehouse_id", e.target.value)}
            options={[
              { value: "", label: t("chooseSite") },
              ...warehouses.map(w => ({ value: w.id, label: w.city ? `${w.name} — ${w.city}` : w.name })),
            ]}
          />
        )}

        {type === "transfer" && form.from_warehouse_id && form.to_warehouse_id && form.from_warehouse_id === form.to_warehouse_id && (
          <p className="text-xs text-red-600">{t("errorSameWarehouse")}</p>
        )}

        {isLossType && (
          <div className="rounded-lg border border-yellow-200 bg-yellow-50 p-4 space-y-3">
            <p className="text-xs font-semibold text-yellow-800 uppercase tracking-wide">Détails de la perte</p>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Motif <span className="text-red-500">*</span>
              </label>
              <select
                value={form.motif}
                onChange={e => set("motif", e.target.value)}
                className="w-full px-3 py-2 text-sm border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white"
              >
                <option value="">-- Sélectionner un motif --</option>
                {(MOTIFS[type as "damaged" | "lost" | "destroyed"] ?? []).map(m => (
                  <option key={m} value={m}>{m}</option>
                ))}
              </select>
            </div>
            <Input
              label="Valeur unitaire estimée (optionnel)"
              type="number"
              min="0"
              step="any"
              value={form.valeur_unitaire}
              onChange={e => set("valeur_unitaire", e.target.value)}
              placeholder="0.00"
            />
          </div>
        )}

        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">{isLossType ? "Commentaire (optionnel)" : t("labelNote")}</label>
          <textarea
            value={form.note}
            onChange={e => set("note", e.target.value)}
            rows={2}
            placeholder={
              type === "damaged" ? t("placeholderDamaged") :
              type === "lost" ? t("placeholderLost") :
              type === "destroyed" ? t("placeholderDestroyed") :
              t("placeholderDefault")
            }
            className="w-full px-3 py-2 text-sm border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 resize-none"
          />
        </div>

        {error && <p className="text-sm text-red-600 bg-red-50 px-3 py-2 rounded-lg">{error}</p>}

        <div className="flex justify-end gap-3 pt-2">
          <Button variant="secondary" onClick={() => router.back()}>{t("cancel")}</Button>
          {canSave && (
          <Button onClick={handleSave} disabled={!isValid || saving}>
            {saving ? t("saving") : t("save")}
          </Button>
          )}
        </div>
      </div>

      {/* Modal confirmation mouvement de stock */}
      <Modal open={confirmOpen && canSave} onClose={() => setConfirmOpen(false)} title="Confirmer le mouvement de stock">
        <div className="space-y-4">
          <div className={`flex items-start gap-3 p-4 rounded-xl border text-sm ${cfg.color}`}>
            {(() => { const Icon = cfg.icon; return <Icon className="w-4 h-4 flex-shrink-0 mt-0.5" /> })()}
            <div>
              <p className="font-semibold mb-1">{cfg.label}</p>
              <p>{cfg.description}</p>
            </div>
          </div>
          <div className="bg-gray-50 rounded-xl p-4 space-y-2 text-sm">
            <div className="flex justify-between">
              <span className="text-gray-500">Produit</span>
              <span className="font-medium text-gray-900">{selectedProduct?.name ?? "—"}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-gray-500">Quantité</span>
              <span className="font-medium text-gray-900">{form.quantity} {selectedProduct?.unit?.name ?? ""}</span>
            </div>
            {cfg.needsFrom && form.from_warehouse_id && (
              <div className="flex justify-between">
                <span className="text-gray-500">De</span>
                <span className="font-medium text-gray-900">{warehouses.find(w => w.id === form.from_warehouse_id)?.name ?? "—"}</span>
              </div>
            )}
            {cfg.needsTo && form.to_warehouse_id && (
              <div className="flex justify-between">
                <span className="text-gray-500">Vers</span>
                <span className="font-medium text-gray-900">{warehouses.find(w => w.id === form.to_warehouse_id)?.name ?? "—"}</span>
              </div>
            )}
            {isLossType && form.motif && (
              <div className="flex justify-between">
                <span className="text-gray-500">Motif</span>
                <span className="font-medium text-gray-900 text-right max-w-xs">{form.motif}</span>
              </div>
            )}
            {isLossType && form.valeur_unitaire && (
              <div className="flex justify-between">
                <span className="text-gray-500">Valeur unitaire</span>
                <span className="font-medium text-gray-900">{parseFloat(form.valeur_unitaire).toLocaleString("fr")} GNF</span>
              </div>
            )}
            {form.note && (
              <div className="flex justify-between">
                <span className="text-gray-500">{isLossType ? "Commentaire" : "Note"}</span>
                <span className="font-medium text-gray-900 text-right max-w-xs">{form.note}</span>
              </div>
            )}
          </div>
          <div className="flex justify-end gap-3 pt-2">
            <Button variant="secondary" onClick={() => setConfirmOpen(false)}>Annuler</Button>
            <Button onClick={doSave} disabled={saving}>
              {saving ? "Enregistrement…" : "Confirmer"}
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  )
}
