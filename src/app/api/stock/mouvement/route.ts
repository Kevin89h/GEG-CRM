import { NextResponse } from "next/server"

// The direct manual move of before (no document, no reference, no validation) is closed: GEG 29/12/2026. An exceptional
// move is a request with a reason and a file, validated by an Admin; a correction of quantity is an inventory.
export async function POST() {
  return NextResponse.json({ error: "Un mouvement sans document n'est plus possible : utilisez « Mouvements exceptionnels » (motif, justificatif, validation par un Admin) ou un inventaire pour corriger une quantité." }, { status: 410 })
}
