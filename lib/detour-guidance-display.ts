import type { DetourTimelineStep } from "./detour-presentation";

type Maneuver = DetourTimelineStep["iconType"];

// Local HDMS shapes shared by React and Leaflet. Keep the existing HDMS
// roundabout glyph; these are affordances, not provider data or assets.
export const detourGuidancePaths: Readonly<Record<Maneuver, readonly string[]>> = {
  start: ["M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7zm0 9.5a2.5 2.5 0 0 1 0-5 2.5 2.5 0 0 1 0 5z"],
  end: ["M4 22V3m0 0s1-1 4-1 5 2 8 2 4-1 4-1v12s-1 1-4 1-5-2-8-2-4 1-4 1"],
  turn_right: ["M4 4v7a4 4 0 0 0 4 4h12"],
  turn_left: ["M20 4v7a4 4 0 0 1-4 4H4"],
  slight_right: ["M7 17 17 7M7 7h10v10"],
  slight_left: ["M17 17 7 7m10 0H7v10"],
  uturn: ["m9 14-5-5 5-5M4 9h10.5a5.5 5.5 0 0 1 0 11H11"],
  roundabout: ["M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8", "M21 3v5h-5"],
  instruction: ["M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01"],
  straight: ["M12 19V5m-7 7 7-7 7 7"],
};

// Original HDMS hooked turn chevrons retain their independent arrowheads.
export const detourGuidanceArrowheads: Readonly<Partial<Record<Maneuver, string>>> = {
  turn_right: "15 10 20 15 15 20",
  turn_left: "9 10 4 15 9 20",
};

export function getDetourGuidanceDisplay(step: DetourTimelineStep) {
  if (step.iconType === "instruction") return { prefix: "", action: "", separator: "", body: step.title, below: step.detail };
  if (step.iconType === "start" || step.iconType === "end") return { prefix: "", action: step.title, separator: "", body: "", below: step.detail };

  const prefix = step.title.match(/^สุดทาง[ \t]*/)?.[0] ?? "";
  const leadingSeparator = step.inlineSeparator ?? " ";
  // Emphasize a directly connected road preposition, but do not move any
  // original punctuation (e.g. “เลี้ยวซ้าย: เข้าสู่...”) into the phrase.
  const connector = /[:：]/.test(leadingSeparator) ? "" :
    /^(?:เข้าสู่|ออกสู่|ไปยัง|เข้าทาง|สู่)/.exec(step.detail)?.[0] ?? "";
  const remainder = step.detail.slice(connector.length);
  return {
    prefix,
    action: step.title.slice(prefix.length) + (connector ? leadingSeparator + connector : ""),
    separator: connector ? remainder.match(/^\s*/)?.[0] ?? "" : leadingSeparator,
    body: remainder.trimStart(),
    below: "",
  };
}
