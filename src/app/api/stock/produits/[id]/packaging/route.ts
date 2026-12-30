import { NextResponse } from "next/server"

// Several packagings and prices per sheet no longer exist (GEG 30/12/2026): one sheet = one packaging, one purchase price, one selling price.
export async function POST() {
  return NextResponse.json({ error: "Une fiche n'a qu'un conditionnement : créez une fiche par conditionnement." }, { status: 410 })
}
