import React from "react";
import { parseAdviceText } from "@/lib/advice-format";
import { DetourGuidanceLead } from "./DetourGuidanceStep";
import { getDetourGuidanceDisplay } from "@/lib/detour-guidance-display";
import { presentSavedDetourStep } from "@/lib/detour-presentation";

// Shows detour advice the way the owner's document does: a bold direction heading, numbered steps with a bold
// "จุดเริ่มต้น:" / "จุดสิ้นสุด:", and indented summary lines with a bold label. Text that does not follow the format
// is still shown line by line, so older advice keeps working. Used on the public page and in the admin preview.
export function AdviceText({
  text,
  className = "",
  hideDistanceAndDuration = false,
}: {
  text: string;
  className?: string;
  hideDistanceAndDuration?: boolean;
}) {
  const blocks = React.useMemo(() => {
    const parsed = parseAdviceText(text);
    if (!hideDistanceAndDuration) return parsed;
    return parsed.filter(
      (block) =>
        !(
          block.kind === "summary" &&
          /^(?:รวมระยะทาง|ระยะเวลาเดินทาง|ใช้เวลาเดินทาง)/i.test(block.label)
        )
    );
  }, [text, hideDistanceAndDuration]);
  if (blocks.length === 0) return null;

  return (
    <div className={`space-y-1.5 text-xs leading-relaxed ${className}`}>
      {blocks.map((block, index) => {
        if (block.kind === "heading") {
          return (
            <div key={index} className="pt-[0.615em] font-heading text-[0.8125rem] font-bold text-amber-200 first:pt-0">
              <span aria-hidden="true" className="text-amber-400/60">=== </span>
              {block.text}
              <span aria-hidden="true" className="text-amber-400/60"> ===</span>
            </div>
          );
        }
        if (block.kind === "step") {
          const step = presentSavedDetourStep([block.label, block.text].filter(Boolean).join(" "), Number(block.number));
          const { below: formattedBelow } = getDetourGuidanceDisplay(step);
          const below = block.label && !step.badge ? block.text : formattedBelow;
          const endpoint = step.iconType === "start" || step.iconType === "end";
          const recordedMeters = step.badge.match(/^([0-9]+(?:\.[0-9]+)?)\s*(กม\.|ม\.)$/);
          // Keep tiny legacy distances as part of staff prose, so an
          // unsupported distance is not promoted to a validated metric badge.
          const unverifiedBadge = !!recordedMeters && Number(recordedMeters[1]) * (recordedMeters[2] === "กม." ? 1000 : 1) <= 1;
          const legacySuffix = unverifiedBadge ? block.text.match(/\s*\([^()]*\)\s*$/)?.[0] ?? "" : "";
          const shownStep = block.label ? { ...step, title: block.label } :
            { ...step, detail: step.detail + legacySuffix };

          return (
            <div key={index} className="flex flex-wrap items-start gap-[0.5em]" data-advice-step={block.number} data-guidance-maneuver={step.iconType}>
              <span className="w-[1.667em] shrink-0 text-right font-semibold tabular-nums hdms-guide-copy">{block.number}.</span>
              <div className="min-w-0 flex-1 break-words" data-advice-step-detail>
                {step.iconType === "instruction" ? <span className="hdms-guide-copy">{block.text}</span> : <>
                  <DetourGuidanceLead step={shownStep} inlineEndpointBody={endpoint ? below : undefined} />
                  {!endpoint && below && <p className="doh-detour-step-detail hdms-guide-copy">{below}</p>}
                </>}
              </div>
              {step.iconType !== "instruction" && !unverifiedBadge && step.badge && <span className="doh-detour-step-badge hdms-guide-badge shrink-0 rounded-full border px-2 py-0.5 font-semibold">{step.badge}</span>}
            </div>
          );
        }
        if (block.kind === "summary") {
          return (
            <div key={index} className="flex gap-[0.5em] pl-[2em]">
              <span aria-hidden="true" className="shrink-0 text-amber-300">-</span>
              <span className="min-w-0 break-words">
                {block.label && <strong className="font-bold text-amber-200">{block.label} </strong>}
                {block.text}
              </span>
            </div>
          );
        }
        if (/^(?:ยังไม่มีคำแนะนำ|เส้นทางเลี่ยงนี้เปิดใช้งานเฉพาะ)/.test(block.text)) {
          return (
            <div
              key={index}
              role="status"
              className="rounded-xl border border-amber-500/40 bg-amber-950/35 px-3 py-2 text-xs text-amber-200 leading-relaxed break-words"
            >
              {block.text}
            </div>
          );
        }
        return (
          <div key={index} className="break-words">
            {block.text}
          </div>
        );
      })}
    </div>
  );
}

