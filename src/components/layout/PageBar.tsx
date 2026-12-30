"use client"

import { useEffect } from "react"
import Link from "next/link"
import { usePathname, useRouter, useSearchParams } from "next/navigation"
import { ArrowLeft } from "lucide-react"
import { usePerms } from "@/components/PermissionsProvider"
import { pagePermissions } from "@/lib/permissions"
import { BUILT_AT, COMMIT, IS_TEST_SITE, VERSION } from "@/lib/version"

// CRM standard (GEG 30/12/2026): every page but the dashboard has the same back arrow, at the same place. It leads to the
// page the user came from (never back into a creation form), with its filters; without one, to the list of the page.
// A detail page also keeps the direct link to its list.
type Visit = { key: string; url: string }
const LISTS: [RegExp, string, string, string][] = [
  [/^ventes\/devis\/(?!nouveau)[^/]+$/, "ventes/devis", "Devis", "Quotes"],
  [/^ventes\/factures\/[^/]+$/, "ventes/factures", "Factures", "Invoices"],
  [/^ventes\/bons-livraison\/[^/]+$/, "ventes/bons-livraison", "Bons de livraison", "Delivery notes"],
  [/^achats\/(?!fournisseurs)[^/]+(\/modifier)?$/, "achats", "Commandes fournisseurs", "Purchase orders"],
  [/^comptabilite\/factures-fournisseurs\/[^/]+$/, "comptabilite/factures-fournisseurs", "Factures fournisseurs", "Supplier invoices"],
  [/^comptes\/[^/]+$/, "comptes", "Comptes", "Accounts"],
  [/^deals\/[^/]+$/, "deals", "Opportunités", "Deals"],
  [/^stock\/entrepots\/[^/]+$/, "stock/entrepots", "Dépôts", "Depots"],
  [/^stock\/produits\/rattachements$/, "stock/produits", "Catalogue", "Catalogue"],
  [/^stock\/produits\/fusion$/, "stock/produits", "Catalogue", "Catalogue"],
  [/^stock\/inventaire\/ajustement$/, "stock/inventaire", "Inventaires", "Stock counts"],
]
const NOT_A_TARGET = /\/(nouveau|modifier|pdf|acces-refuse|bon-livraison|ajustement)$/

export default function PageBar({ locale, schema }: { locale: string; schema: string }) {
  const router = useRouter()
  const { can } = usePerms()
  const pathname = usePathname(), params = useSearchParams()
  const path = pathname.replace(new RegExp(`^/${locale}/?`), "")
  const home = !path || path === "dashboard"
  const session = params.get("session")
  const query = params.toString()
  const url = query ? `${pathname}?${query}` : pathname, key = session ? `${pathname}#${session}` : pathname
  const store = `pages:${schema}`
  const read = (): Visit[] => { try { return JSON.parse(sessionStorage.getItem(store) ?? "[]") } catch { return [] } }

  useEffect(() => {
    const seen = read(), i = seen.findIndex(v => v.key === key)
    try { sessionStorage.setItem(store, JSON.stringify([...(i >= 0 ? seen.slice(0, i) : seen), { key, url }].slice(-40))) } catch { /* private browsing */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, url, store])

  const list = LISTS.find(([re]) => re.test(path)), inList = path === "stock/inventaire" && !!session
  const parent = inList ? { path, label: locale === "en" ? "Stock counts" : "Inventaires" } : list ? { path: list[1], label: locale === "en" ? list[3] : list[2] } : null
  const keys = parent ? pagePermissions(parent.path) : null
  const back = () => {
    const target = read().filter(v => v.key !== key && !NOT_A_TARGET.test(v.key)).pop()
    router.push(target?.url ?? `/${locale}/${parent?.path ?? (path.includes("/") ? path.split("/")[0].replace("parametres", "dashboard").replace("contacts", "contacts") : "dashboard")}`)
  }
  const built = BUILT_AT ? new Date(BUILT_AT).toLocaleString("fr-FR", { timeZone: "Africa/Conakry", dateStyle: "short", timeStyle: "short" }) : null
  if (home && !IS_TEST_SITE) return null
  return (
    <div className="no-print flex flex-wrap items-center gap-x-3 gap-y-1 mb-3 text-sm" data-no-pdf>
      {!home && (
        <button type="button" onClick={back} data-testid="page-back" className="inline-flex items-center gap-1.5 py-1.5 pr-2 font-medium text-gray-600 hover:text-blue-700">
          <ArrowLeft className="w-4 h-4" /> {locale === "en" ? "Back" : "Retour"}
        </button>
      )}
      {parent && (!keys || keys.some(can)) && <><span className="text-gray-300">|</span><Link href={`/${locale}/${parent.path}`} className="py-1.5 text-gray-500 hover:text-blue-700 hover:underline">{parent.label}</Link></>}
      {IS_TEST_SITE && (
        <span className="ml-auto text-[11px] text-gray-500" data-testid="version" title={COMMIT ? `Code ${COMMIT}` : undefined}>
          <span className="font-medium text-amber-700">Environnement de test</span> · Version {VERSION}{built && ` · Mise à jour le ${built}`}
        </span>
      )}
    </div>
  )
}
