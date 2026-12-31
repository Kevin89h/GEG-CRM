// Version shown on the test site (GEG 30/12/2026). One line to raise at each delivery; what each version contains is
// written in VERSIONS.md, and the exact code is the commit. Nothing is shown in production.
export const VERSION = "1.6"   // parcours 1, consommable hors stock partout, textes d'aide en infobulles
export const COMMIT = (process.env.NEXT_PUBLIC_COMMIT ?? "").slice(0, 7)
export const BUILT_AT = process.env.NEXT_PUBLIC_BUILT_AT ?? ""
export const IS_TEST_SITE = process.env.NEXT_PUBLIC_DEPLOY_ENV !== "production"
