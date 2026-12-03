import { NextRequest, NextResponse } from "next/server"
import { createAdminClient } from "@/lib/supabase/admin"
import { guard, requireSchemaAccess } from "@/lib/access"
import { getCompanySchema } from "@/lib/company"

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  // D-C : société active (rien de Guinée en dur)
  const schema = await getCompanySchema()
  const denied = await guard(() => requireSchemaAccess(schema))
  if (denied) return denied
  const { id } = await params
  const body = await req.json()
  const db = createAdminClient().schema(schema)

  const { data, error } = await db
    .from("product_documents")
    .insert({
      product_id: id,
      type: body.type,
      name: body.name,
      url: body.url,
      file_size: body.file_size ?? null,
    })
    .select()
    .single()

  if (error) return NextResponse.json({ error: error.message }, { status: 400 })
  return NextResponse.json(data)
}
