import { type ClassValue, clsx } from "clsx"
import { twMerge } from "tailwind-merge"

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

export function formatNumber(value: number, decimals = 0): string {
  return new Intl.NumberFormat("fr-FR", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(value)
}

export function formatCurrency(value: number, currency: string) {
  const locales: Record<string, string> = { USD: "en-US", GNF: "fr-FR", EUR: "fr-FR", XOF: "fr-FR" }
  const noDecimals = ["GNF", "XOF"]
  const fracDigits = noDecimals.includes(currency) ? 0 : 2
  return new Intl.NumberFormat(locales[currency] ?? "fr-FR", {
    style: "currency",
    currency,
    minimumFractionDigits: fracDigits,
    maximumFractionDigits: fracDigits,
  }).format(value)
}

export function formatDate(date: string, locale: string = "fr") {
  return new Intl.DateTimeFormat(locale, { dateStyle: "medium" }).format(new Date(date))
}

export function initials(name: string) {
  return name
    .split(" ")
    .map(n => n[0])
    .slice(0, 2)
    .join("")
    .toUpperCase()
}

/** Texts recorded before the "short dashes only" rule: shown and printed with "-", the record itself is untouched */
export const shortDash = <T extends string | null | undefined>(s: T): T => (typeof s === "string" ? s.replace(/[\u2014\u2013]/g, "-") as T : s)
