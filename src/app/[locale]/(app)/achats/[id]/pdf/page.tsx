import { redirect } from "next/navigation"

// Former print page, which printed inside the screen of the CRM (blank sheet). The link still works and opens the real PDF.
export default async function AchatPdfPage({ params }: { params: Promise<{ id: string }> }) {
  redirect(`/api/achats/${(await params).id}/pdf`)
}
