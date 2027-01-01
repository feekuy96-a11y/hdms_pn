import type { ComponentProps, ReactNode } from "react";
import { ActionButton } from "@/components/admin/ui";
import { Plus, Wand2 } from "lucide-react";

export function RouteToolGroup({ title, children, buttons }: { title: string; children?: ReactNode; buttons?: ReactNode }) {
  return <fieldset className="min-w-0 space-y-2 rounded-xl border border-slate-500/80 bg-slate-900/70 px-3 pb-3 pt-1">
    <legend className="max-w-full break-words px-1.5 text-sm font-bold text-slate-100">{title}</legend>
    {buttons && <div className="flex flex-wrap gap-2">{buttons}</div>}
    {children}
  </fieldset>;
}
const labels = {
  move: "ลากจุดดัด", remove: "ลบจุดดัด", midpoint: "เพิ่มจุดกึ่งกลางอัตโนมัติ",
  undo: "ย้อนกลับ", redo: "ทำซ้ำ", restore: "คืนค่าแนวเดิม",
} as const;
export function RouteVertexButton({ tool, ...props }: Omit<ComponentProps<typeof ActionButton>, "children"> & { tool: keyof typeof labels }) {
  return <ActionButton variant={tool === "remove" ? "danger" : "secondary"} className={`min-h-11 ${tool === "midpoint" ? "text-amber-300" : tool === "restore" ? "text-sky-300" : ""}`} {...props}>
    {tool === "midpoint" && <Plus className="h-3.5 w-3.5" aria-hidden="true" />}{labels[tool]}</ActionButton>;
}

export function RouteCalculateControl({ id, help, disabled, onClick, adjacentAction }: {
  id: string; help: string; disabled: boolean; onClick: () => void; adjacentAction?: ReactNode;
}) {
  return <>
    <p id={id} role="status" className="text-xs text-slate-300">{help}</p>
    <div className="flex flex-wrap items-start gap-2">
      <ActionButton variant="primary" className="min-h-11 w-full aria-disabled:cursor-not-allowed aria-disabled:opacity-70 sm:w-auto"
        aria-disabled={disabled} aria-describedby={id} onClick={() => { if (!disabled) onClick(); }}>
        <Wand2 className="h-4 w-4" aria-hidden="true" /> คำนวณตามถนน
      </ActionButton>
      {adjacentAction}
    </div>
  </>;
}
