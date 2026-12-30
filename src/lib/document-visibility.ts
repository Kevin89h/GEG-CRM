import { isAdminRole } from "@/lib/roles"

/** Visibilities of the document library a role may open: everything for an Admin, else "all" and the role's own. */
export function visibleDocuments(role: string | null | undefined): string[] {
  if (isAdminRole(role)) return ["all", "admin", "finance", "management"]
  if (role === "finance") return ["all", "finance"]
  if (role === "management" || role === "manager") return ["all", "management"]
  return ["all"]
}
