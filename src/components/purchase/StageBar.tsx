import { Check } from "lucide-react"
import { STAGES, STAGE_LABEL, type PurchaseStage } from "@/lib/purchase"
import { cn } from "@/lib/utils"

const PILL: Record<string, string> = {
  Brouillon: "bg-gray-100 text-gray-600", "Commandée": "bg-blue-50 text-blue-700", "Partiellement réceptionnée": "bg-amber-50 text-amber-700", "Réceptionnée": "bg-emerald-50 text-emerald-700", "Annulée": "bg-red-50 text-red-700",
}
export const StagePill = ({ label }: { label: string }) => <span className={cn("inline-block px-2 py-0.5 rounded-md text-xs font-medium whitespace-nowrap", PILL[label] ?? "bg-gray-100 text-gray-600")}>{label}</span>

/** The only progress indicator of an order. A direct full reception skips the partial step, shown as not needed. */
export function StageBar({ stage, skippedPartial }: { stage: PurchaseStage; skippedPartial: boolean }) {
  if (stage === "cancelled") return <p className="px-4 py-3 rounded-lg bg-red-50 text-red-700 text-sm font-medium">Commande annulée</p>
  const at = STAGES.indexOf(stage)
  return (
    <ol className="grid grid-cols-4" aria-label="Avancement de la commande">
      {STAGES.map((s, i) => {
        const skipped = s === "partial" && stage === "received" && skippedPartial
        const done = (i < at && !skipped) || stage === "received" && s === "received", current = i === at && !done
        return (
          <li key={s} aria-current={i === at ? "step" : undefined} className="relative flex flex-col items-center text-center">
            {i > 0 && <span className={cn("absolute top-4 right-1/2 w-full h-0.5", i <= at ? "bg-emerald-600" : "bg-gray-200")} />}
            <span className={cn("relative z-10 w-8 h-8 rounded-full flex items-center justify-center text-sm font-semibold border-2", done ? "bg-emerald-600 border-emerald-600 text-white" : current ? "bg-blue-600 border-blue-600 text-white" : "bg-white border-gray-300 text-gray-400")}>{done ? <Check className="w-4 h-4" /> : i + 1}</span>
            <span className={cn("mt-1.5 px-1 text-xs sm:text-sm font-medium", done ? "text-emerald-700" : current ? "text-blue-700" : "text-gray-400")}>{STAGE_LABEL[s]}{skipped && <span className="block text-[11px] font-normal">sans objet</span>}</span>
          </li>)
      })}
    </ol>
  )
}
