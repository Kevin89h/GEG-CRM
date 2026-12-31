// Controlled lists of the catalogue (GEG 30/12/2026, journey 1 lot 3). Pure helpers shared by the creation form, the sheet and the
// settings. The database applies the same rules (migrations 20270103120000 and 20270104120000): these ones only show the right fields.
export type GradeList = "sae" | "sae_trans" | "iso_vg" | "nlgi"
/** label: words of the product form; setting: words of the settings, where engine and transmission grades are two lists */
export const GRADE: Record<GradeList, { label: string; setting: string; prefix: string }> = {
  sae: { label: "Grade SAE", setting: "SAE moteur", prefix: "SAE " }, sae_trans: { label: "Grade SAE", setting: "SAE transmission", prefix: "SAE " },
  iso_vg: { label: "Grade ISO VG", setting: "ISO VG", prefix: "ISO VG " }, nlgi: { label: "Grade NLGI", setting: "NLGI", prefix: "NLGI " },
}
export interface Category {
  id: string; name: string; parent_id: string | null; product_types: string[] | null; is_active: boolean
  grade_list: GradeList | null; grade_required: boolean; grade_exempt: boolean; sub_required: boolean
}
export type ListName = "marque" | GradeList | "contenant" | "mesure" | "contenance"
export interface CatalogValue { id: string; list: ListName; name: string; cle: string; label: string | null; capacity: number | null; measure: string | null; family: string | null; factor: number | null; is_active: boolean }
/** Simple lists managed in the settings */
export const LISTS: Record<ListName, { label: string; one: string; hint: string; example?: string; prefix?: string; used?: string }> = {
  marque: { label: "Marques", one: "Nouvelle marque", hint: "Une seule écriture par marque : majuscules, espaces et accents ne créent pas de doublon.", used: "fiche" },
  sae: { label: "Grades SAE moteur", one: "Nouveau grade SAE", hint: "Proposés pour les huiles moteur.", example: "15W-40", prefix: "SAE ", used: "fiche" },
  sae_trans: { label: "Grades SAE transmission", one: "Nouveau grade SAE", hint: "Proposés pour les huiles de transmission automobile.", example: "80W-90", prefix: "SAE ", used: "fiche" },
  iso_vg: { label: "Grades ISO VG", one: "Nouveau grade ISO VG", hint: "Proposés pour les huiles hydrauliques, industrielles et d'engrenages industrielles.", example: "46", prefix: "ISO VG ", used: "fiche" },
  nlgi: { label: "Grades NLGI", one: "Nouveau grade NLGI", hint: "Proposés pour les graisses.", example: "2", prefix: "NLGI ", used: "fiche" },
  contenant: { label: "Types de contenants", one: "Nouveau contenant", hint: "Servent à composer les conditionnements.", example: "Jerrican", used: "conditionnement" },
  contenance: { label: "Contenances", one: "Nouvelle contenance", hint: "1 000 mL et 1 L sont la même contenance.", used: "conditionnement" },
  mesure: { label: "Unités de mesure", one: "Nouvelle unité", hint: "Servent à écrire les contenances.", example: "cL" },
}
const size = (v: CatalogValue) => (v.list === "contenance" ? (v.measure === "L" || v.measure === "mL" ? 0 : 1e12) + Number(v.capacity) * ({ L: 1000, kg: 1000, t: 1e6 }[v.measure ?? ""] ?? 1) : 0)
export const sortValues = <T extends CatalogValue>(l: T[]) => [...l].sort((a, b) => size(a) - size(b) || (a.list in GRADE ? parseInt(a.name) - parseInt(b.name) || b.name.length - a.name.length : 0) || a.name.localeCompare(b.name, "fr", { sensitivity: "base", numeric: true }))
export interface CatalogLists { categories: Category[]; brands: string[]; grades: Record<GradeList, string[]> }

export const mainCategories = (all: Category[], type: string) => all.filter(c => !c.parent_id && (c.product_types ?? []).includes(type))
export const subCategories = (all: Category[], id: string) => (id ? all.filter(c => c.parent_id === id) : [])
/** The grade that fits the family of the product, null when none does (no viscosity field is shown). exempt: « Non applicable » is a valid,
 *  explicit choice for this family; a grade left empty never is when it is mandatory. */
export function gradeRule(all: Category[], categoryId: string, subId: string): { list: GradeList; required: boolean; exempt: boolean } | null {
  const c = all.find(x => x.id === categoryId), s = all.find(x => x.id === subId && x.parent_id === categoryId)
  const from = s?.grade_list ? s : c
  return from?.grade_list ? { list: from.grade_list, required: from.grade_required, exempt: from.grade_exempt } : null
}

export interface Classement { product_type: string; category_id: string; subcategory_id: string; grade: string; grade_na: boolean }
/** What a new choice makes meaningless is emptied: a tyre never keeps the grade of an oil */
export function classer(all: Category[], now: Classement, change: Partial<Classement>): Classement {
  const n = { ...now, ...change }
  if (n.category_id && n.product_type !== now.product_type && !mainCategories(all, n.product_type).some(c => c.id === n.category_id)) n.category_id = ""
  if (n.category_id !== now.category_id) n.subcategory_id = ""
  const before = gradeRule(all, now.category_id, now.subcategory_id)?.list, after = gradeRule(all, n.category_id, n.subcategory_id)?.list
  if (before !== after || n.subcategory_id !== now.subcategory_id) n.grade_na = false
  if (before !== after) n.grade = ""
  if (n.grade) n.grade_na = false
  return n
}
/** First missing choice, in the words of the form */
export function classementError(all: Category[], c: Classement): string | null {
  const cat = all.find(x => x.id === c.category_id), rule = gradeRule(all, c.category_id, c.subcategory_id)
  if (!cat) return "Choisissez la catégorie."
  if (cat.sub_required && !c.subcategory_id) return "Choisissez la sous-catégorie."
  return rule?.required && !c.grade && !(rule.exempt && c.grade_na) ? `Choisissez le ${GRADE[rule.list].label.replace("Grade", "grade")}${rule.exempt ? ", ou « Non applicable »" : ""}.` : null
}
