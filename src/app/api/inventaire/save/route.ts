import { NextResponse } from "next/server"

// AR-3 (décision GEG du 03/12/2026) : l'ajustement direct d'inventaire est fermé. Un inventaire passe désormais par une
// session (comptage à l'aveugle, écarts, recomptage et justification) validée par un Admin ou un Super admin DISTINCT
// de la personne qui a compté : POST /api/stock/operations (actions « inventaire.* »). La base refuse aussi l'ancien chemin.
export async function POST() {
  return NextResponse.json({
    error: "L'inventaire direct n'existe plus : ouvrez une session d'inventaire (Stock → Inventaire). La validation est faite par un autre Admin.",
  }, { status: 410 })
}
