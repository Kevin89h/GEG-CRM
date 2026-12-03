import { NextResponse } from "next/server"
import { createAdminClient, createSchemaClient } from "@/lib/supabase/admin"
import { COMPANY_SCHEMAS } from "@/lib/access"
import { sendPushToUser } from "@/lib/webpush"

// Daily (vercel.json) — chantier stock, for EVERY company (D-C):
// - AR-12 / AR-15: signed proofs missing at J+1, then every day (responsible employee, company Admins, Super admins);
// - AR-14: references at or below their minimum threshold (company Managers and Admins, once a day per reference).
// The database functions write the in-app notifications; web push is sent for the ones created by this run.
export async function GET(req: Request) {
  const auth = req.headers.get("authorization")
  if (!process.env.CRON_SECRET || auth !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }
  const started = new Date().toISOString()
  const result: Record<string, { relances: number | null; seuils: number | null; erreurs: string[] }> = {}
  for (const schema of COMPANY_SCHEMAS) {
    const db = createSchemaClient(schema)
    const r1 = await db.rpc("justificatifs_relancer")
    const r2 = await db.rpc("seuils_notifier")
    result[schema] = {
      relances: r1.error ? null : (r1.data as number),
      seuils: r2.error ? null : (r2.data as number),
      erreurs: [r1.error?.message, r2.error?.message].filter(Boolean) as string[],
    }
  }
  const { data: created } = await createAdminClient().from("notifications")
    .select("user_id, title, body, link").in("type", ["justificatif_manquant", "stock_seuil"]).gte("created_at", started)
  await Promise.allSettled((created ?? []).map(n => sendPushToUser(n.user_id, { title: n.title, body: n.body, url: n.link, tag: `stock-${n.link}` })))
  const failed = Object.values(result).some(r => r.erreurs.length)
  return NextResponse.json({ ok: !failed, result, push: created?.length ?? 0 }, { status: failed ? 500 : 200 })
}
