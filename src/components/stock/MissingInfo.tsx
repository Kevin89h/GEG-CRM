"use client"

import { useState } from "react"
import { Button } from "@/components/ui/Button"

/** Missing items are stored in one text, separated by ";" */
const split = (text: string | null | undefined) => (text ?? "").split(/\s*;\s*|\r?\n/).map(s => s.trim()).filter(Boolean)
export type MissingPatch = { to_complete: boolean; missing_info?: string | null }

/** « Informations à compléter » of a sheet: editable with "produits.gerer" (checked again by the API), read only otherwise. */
export default function MissingInfo({ toComplete, missing, canManage, busy, onSave }: {
  toComplete: boolean; missing: string | null | undefined; canManage: boolean; busy: boolean; onSave: (patch: MissingPatch) => Promise<boolean>
}) {
  const items = split(missing)
  const [draft, setDraft] = useState<{ text: string; complete: boolean } | null>(null)
  const start = () => setDraft({ text: items.join("\n"), complete: items.length > 0 && !toComplete })
  if (!toComplete && !items.length && !draft) return canManage ? <p className="text-right"><button type="button" onClick={start} className="text-xs text-gray-500 hover:text-orange-700 hover:underline">Signaler des informations manquantes</button></p> : null
  return (
    <section data-testid="a-completer" className={`rounded-xl border px-5 py-4 ${toComplete ? "bg-orange-50 border-orange-200" : "bg-white border-gray-200"}`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-sm font-semibold text-gray-900">Informations à compléter <span className={`ml-1 text-[11px] px-2 py-0.5 rounded-md ${toComplete ? "bg-orange-100 text-orange-700" : "bg-emerald-100 text-emerald-700"}`}>{toComplete ? "À compléter" : "Fiche complète"}</span></h2>
        {canManage && !draft && <div className="flex gap-2">
          <Button size="sm" variant="secondary" onClick={start}>Modifier</Button>
          {toComplete && <Button size="sm" disabled={busy} onClick={() => onSave({ to_complete: false })}>Marquer la fiche complète</Button>}
        </div>}
      </div>
      {draft ? (
        <div className="mt-3 space-y-3 text-sm">
          <label className="block text-xs text-gray-600">Ce qu&apos;il manque sur la fiche (une information par ligne)
            <textarea rows={4} className="mt-1 w-full px-3 py-2 text-sm border border-gray-200 rounded-lg bg-white" value={draft.text} onChange={e => setDraft({ ...draft, text: e.target.value })} /></label>
          <label className="flex items-center gap-2"><input type="checkbox" checked={draft.complete} onChange={e => setDraft({ ...draft, complete: e.target.checked })} /> Fiche complète (plus rien à compléter)</label>
          <div className="flex justify-end gap-2"><Button size="sm" variant="secondary" onClick={() => setDraft(null)}>Annuler</Button>
            <Button size="sm" disabled={busy} onClick={async () => { if (await onSave({ missing_info: split(draft.text).join(" ; ") || null, to_complete: !draft.complete })) setDraft(null) }}>Enregistrer</Button></div>
        </div>
      ) : items.length ? <ul className="mt-2 list-disc pl-6 text-sm text-gray-700">{items.map(m => <li key={m}>{m}</li>)}</ul> : <p className="mt-2 text-sm text-gray-500">Aucune information manquante indiquée.</p>}
      {toComplete && !draft && <p className="mt-2 text-xs text-gray-500">Cette fiche peut déjà être utilisée dans les devis et factures.</p>}
    </section>
  )
}
