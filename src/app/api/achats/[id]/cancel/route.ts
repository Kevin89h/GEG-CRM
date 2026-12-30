import { NextRequest, NextResponse } from "next/server"

// Former address of the cancellation, which needed no reason. Kept closed: it now goes through /status with a reason.
export async function POST(_req: NextRequest) {
  return NextResponse.json({ error: "L'annulation demande un motif : utilisez le bouton « Annuler » de la commande" }, { status: 410 })
}
