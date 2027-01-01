import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import ts from "typescript";

const source = readFileSync(new URL("../components/public/usePublicDashboardData.ts", import.meta.url), "utf8");
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
});

test("hidden detour chips are lazy and cached for the current sidebar snapshot", () => {
  const memo = [];
  const derivations = [];
  const active = [{ id: "flood", route_no: "43", is_active: true }];
  const detours = [
    { id: "linked", is_active: true, route_name: "ปน.999" },
    { id: "fallback", is_active: true, description: "ทางเลี่ยง ปน.ถ. 2065" },
    { id: "inactive", is_active: false, description: "ปน.888" },
  ];
  let position = 0;
  let snapshot = { floodRoutes: active, detourRoutes: detours, timelineUpdates: [], linkedRouteNo: "43" };
  const identity = (value) => value;
  const noop = () => {};
  const dependencies = {
    react: {
      useRef: (value) => ({ current: value }),
      useState: (value) => [value, noop],
      useEffect: noop,
      useCallback: identity,
      useMemo: (compute, deps) => {
        const index = position++;
        const prev = memo[index];
        if (prev && deps.every((dep, i) => Object.is(dep, prev.deps[i]))) return prev.value;
        const value = compute();
        memo[index] = { deps, value };
        return value;
      },
    },
    "@tanstack/react-query": { useQuery: ({ queryKey }) => {
      assert.deepEqual(queryKey, ["dohSystemData"]);
      return { data: snapshot, refetch: noop };
    } },
    "@/lib/event-detour-links": {
      getLinkedDetoursForFlood: () => [],
      getLinkedEventsForDetour: (detour, data) => {
        derivations.push([detour.id, data.linkedRouteNo]);
        return detour.id === "linked" ? [{ routeNo: data.linkedRouteNo }] : [];
      },
    },
    "@/lib/gis-filter-rules": { computeGisFilterHighlights: () => ({ filteredFloods: [] }) },
    "@/lib/traffic-presentation": { getTrafficPresentation: () => ({ color: "red" }) },
    "@/lib/flood-event-schema": { parseFloodDirectionMeta: noop },
    "@/lib/gis-utils": { extractDirectionalAdvice: noop },
    "@/lib/use-polling-activity": { usePollingActivity: noop },
    "@/lib/use-system-favicon": { useSystemFavicon: noop },
    "./public-read-state": { inspectPublicReports: noop, resolvePublicReadState: noop },
  };
  const exports = {};
  new Function("require", "exports", outputText)((id) => dependencies[id] ?? {}, exports);
  function chips(sidebarTab) {
    position = 0;
    return exports.usePublicDashboardData({ sidebarTab, selectedRouteFilter: "ALL" }).routeChips;
  }
  assert.deepEqual(chips("FLOOD").map(({ id }) => id), ["ALL", "43"]);
  snapshot = { ...snapshot, linkedRouteNo: "44" };
  chips("FLOOD");
  assert.deepEqual(derivations, [], "hidden tab does no detour relationship work, even after refresh");
  const first = chips("DETOUR");
  assert.deepEqual(first, [
    { id: "ALL", label: "ทุกสายทาง", count: 2 },
    { id: "44", label: "ทล.44", count: 1 },
    { id: "ปน.ถ.2065", label: "ปน.ถ.2065", count: 1 },
  ]);
  chips("FLOOD");
  assert.equal(chips("DETOUR"), first, "tab toggles reuse result and its reference");
  assert.deepEqual(derivations, [["linked", "44"], ["fallback", "44"]]);

  snapshot = { ...snapshot, linkedRouteNo: "45" };
  const refreshed = chips("DETOUR");
  assert.equal(refreshed[1].label, "ทล.45");
  assert.equal(chips("DETOUR"), refreshed);
  assert.deepEqual(derivations.slice(2), [["linked", "45"], ["fallback", "45"]]);
});
