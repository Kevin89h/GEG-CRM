"use client"

import Link from "next/link"
import { DataTable } from "@/components/ui/DataTable"
import type { TodoRow } from "@/lib/stock-todo"

/** Operations not finished: what remains to be done, and the link that opens each one. */
export function TodoTable({ name, rows, empty }: { name: string; rows: TodoRow[]; empty: string }) {
  return (
    <DataTable name={name} rows={rows} rowKey={r => r.id} initialSort={{ key: "at", dir: "asc" }} empty={empty} searchPlaceholder="Type, numéro, dépôt…" columns={[
      { key: "type", label: "Opération", type: "list", value: r => r.type, render: r => <Link className="font-medium text-blue-700 hover:underline" href={r.href}>{r.type}{r.number && <span className="block text-xs font-normal text-gray-500">{r.number}</span>}</Link> },
      { key: "step", label: "Reste à faire", type: "list", value: r => r.step, render: r => <span className={`px-2 py-0.5 rounded text-xs font-medium ${r.waiting ? "bg-amber-50 text-amber-800" : "bg-blue-50 text-blue-800"}`}>{r.step}</span> },
      { key: "depot", label: "Dépôt", type: "list", value: r => r.depot },
      { key: "at", label: "Créée le", type: "date", value: r => r.at },
      { key: "by", label: "Créée par", type: "list", value: r => r.by },
    ]} />
  )
}
