import type { DetourTimelineStep } from "@/lib/detour-presentation";
import { detourGuidanceArrowheads, detourGuidancePaths, getDetourGuidanceDisplay } from "@/lib/detour-guidance-display";

export function DetourGuidanceLead({ step, inlineEndpointBody }: { step: DetourTimelineStep; inlineEndpointBody?: string }) {
  const display = getDetourGuidanceDisplay(step);
  const { prefix, action } = display;
  const body = inlineEndpointBody ?? display.body;
  const separator = inlineEndpointBody === undefined ? display.separator : " ";
  const arrowhead = detourGuidanceArrowheads[step.iconType];
  return (
    <div className="doh-detour-step-lead hdms-guide-step-lead">
      <svg width={15} height={15} viewBox="0 0 24 24" fill={step.iconType === "start" ? "currentColor" : "none"}
        stroke={step.iconType === "start" ? undefined : "currentColor"} strokeWidth={2.5}
        strokeLinecap="round" strokeLinejoin="round" className="hdms-guide-icon shrink-0" aria-hidden="true"
        data-guide-glyph={step.iconType}>
        {arrowhead && <polyline points={arrowhead} />}
        {detourGuidancePaths[step.iconType].map(path => <path key={path} d={path} />)}
      </svg>
      <span className="hdms-guide-step-text">
        {prefix}
        {action ? <strong className="doh-detour-step-title hdms-guide-title hdms-guide-action">{action}</strong> : null}
        {body ? <>{action ? separator : ""}<span className={action ? "doh-detour-step-detail hdms-guide-copy" : "doh-detour-step-title hdms-guide-copy"} data-guide-body>{body}</span></> : null}
      </span>
    </div>
  );
}
