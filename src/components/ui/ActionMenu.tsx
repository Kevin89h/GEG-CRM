"use client"

import { useState, type ReactNode } from "react"
import { ChevronDown } from "lucide-react"
import { Button } from "@/components/ui/Button"
import { cn } from "@/lib/utils"

/** `off`: why the action is not possible now. It stays visible, greyed, with its reason. */
export interface MenuAction { label: string; icon?: ReactNode; run: () => void; off?: ReactNode; danger?: boolean }

/** Occasional actions of a sheet. On a phone the menu takes the width of the (relative) button row, so it is never cut. */
export function ActionMenu({ items, disabled }: { items: MenuAction[]; disabled?: boolean }) {
  const [open, setOpen] = useState(false)
  if (!items.length) return null
  return (
    <div className="sm:relative" onKeyDown={e => { if (e.key === "Escape") setOpen(false) }}>
      <Button variant="secondary" disabled={disabled} aria-expanded={open} aria-haspopup="menu" onClick={() => setOpen(!open)}>Actions <ChevronDown className="w-4 h-4" /></Button>
      {open && <><div className="fixed inset-0 z-20" onClick={() => setOpen(false)} />
        <div role="menu" className="absolute inset-x-0 top-full sm:left-auto sm:w-80 z-30 mt-1 py-1 bg-white border border-gray-200 rounded-lg shadow-lg">
          {items.map(i => <button key={i.label} type="button" role="menuitem" disabled={!!i.off} onClick={() => { setOpen(false); i.run() }}
            className={cn("flex w-full gap-2.5 px-4 py-2 text-left text-sm hover:bg-gray-50 disabled:text-gray-400 disabled:hover:bg-white", i.danger ? "text-red-600" : "text-gray-700")}>
            {i.icon && <span className="mt-0.5 shrink-0">{i.icon}</span>}<span>{i.label}{i.off && <span className="block text-xs text-gray-500">{i.off}</span>}</span></button>)}
        </div></>}
    </div>
  )
}
