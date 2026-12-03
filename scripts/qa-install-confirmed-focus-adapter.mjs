import { readFile, writeFile } from "node:fs/promises";

if (process.env.CI !== "true" || process.env.HDMS_E2E_ISOLATED_BUILD !== "1" ||
    process.env.HDMS_QA_CONFIRMED_FOCUS !== "1" || process.env.NEXT_PUBLIC_HDMS_CONFIRMED_FOCUS_TURNS !== "1") {
  throw new Error("Disposable CI fixture only");
}
const app = "app/page.tsx";
const original = await readFile(app, "utf8");
const open = "<SharedOperationalMap\n";
if (original.split(open).length !== 2) throw new Error("Fixture injection needs one citizen map entry");
const adapter = `
import type { PublicFocusTurnsSource } from "@/components/map/public-focus-turn-lifecycle";
import type { PublishedTurnContext } from "@/lib/public-confirmed-turn-projection";
const ab = [[101.13, 6.78], [101.145, 6.795], [101.17, 6.81]];
const ba = [[101.17, 6.81], [101.15, 6.796], [101.13, 6.78]];
export const source: PublicFocusTurnsSource = {
  scopeFor(detour, direction): PublishedTurnContext | null {
    const forward = direction === "FORWARD";
    const reason = forward ? "เลี้ยวซ้ายที่แยกสมมุติขาไป" : "เลี้ยวขวาที่แยกสมมุติขากลับ";
    if (detour.id !== "D-2043" || !detour.is_active || !detour.description?.includes(reason) ||
        JSON.stringify(forward ? detour.coordinates_json : detour.reverse_coordinates_json) !== JSON.stringify(forward ? ab : ba)) return null;
    return { routeId: detour.id, direction, revision: (forward ? "a" : "b").repeat(64), state: "PUBLISHED",
      guidance: [{ id: forward ? "public-ab-2" : "public-ba-2", number: 2,
        maneuver: forward ? "LEFT" : "RIGHT", instruction: reason }] };
  },
  async readFresh(scope, signal) {
    const url = new URL("__synthetic-focus-turn-qa", window.location.href);
    url.search = new URLSearchParams(scope).toString();
    const res = await fetch(url, {cache:"no-store",signal});
    return res.ok && res.headers.get("cache-control") === "no-store" ? res.json() : null;
  },
};
`;
await writeFile("app/__synthetic-focus-adapter.ts", adapter, { flag: "wx" });
const importMarker = 'import { getPublicSystemDataAction';
if (original.split(importMarker).length === 2) {
  await writeFile(app, original.replace(importMarker, 'import { source as isolatedFocusTurns } from "./__synthetic-focus-adapter";\n'+importMarker)
    .replace(open, open+"            publicFocusTurns={isolatedFocusTurns}\n"));
} else {
  const importLine = 'import { SharedOperationalMap, type GisMapViewportApi } from "@/components/map/SharedOperationalMap";';
  if (original.split(importLine).length !== 2) throw new Error("Citizen import entry moved");
  await writeFile(app, original.replace(importLine, importLine+'\nimport { source as isolatedFocusTurns } from "./__synthetic-focus-adapter";')
    .replace(open, open+"            publicFocusTurns={isolatedFocusTurns}\n"));
}
