"use client";

import type { DetourRoute } from "@/db/default-data";
import { isDetourDirectionAllowed, type DetourDirection } from "@/lib/detour-presentation";
import { publicDetourDirectionText } from "@/lib/public-detour-guidance";

export function PublicDetourDirectionChoice({ detour, value, onChange }: {
  detour: DetourRoute;
  value?: DetourDirection;
  onChange: (direction: DetourDirection) => void;
}) {
  const directions = (["FORWARD", "REVERSE"] as const).map(direction => ({ direction, ...publicDetourDirectionText(detour, direction) }));
  const labelsOverlap = directions[0].label === directions[1].label;
  return (
    <div role="group" aria-label="เลือกทิศทางการเดินทาง" className="hdms-guide-card hdms-contrast-switch grid w-full gap-1 rounded-xl border p-1 sm:grid-cols-2">
      {directions.map(({ direction, label, markerLabel }) => (
          <button key={direction} type="button" data-public-detour-direction={direction}
            aria-pressed={value === direction} disabled={!isDetourDirectionAllowed(detour.direction_mode, direction)}
            onClick={() => onChange(direction)}
            className="min-h-11 rounded-lg px-2 py-1.5 text-center text-xs font-semibold [overflow-wrap:anywhere] focus-visible:outline-2 focus-visible:outline-amber-400 disabled:cursor-not-allowed">
            <span className="block">{label}</span>
            <span className="block text-[0.75rem]" aria-hidden={labelsOverlap ? undefined : true}>{markerLabel}</span>
          </button>
      ))}
    </div>
  );
}
