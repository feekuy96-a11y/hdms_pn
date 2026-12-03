import type { ConfirmedDetourTurnBatch, DetourGuidanceStep, DetourTurnDirection } from "./confirmed-detour-turns";

type Coordinate = [number, number];
function validPoint(point: Coordinate) {
  return Array.isArray(point) && point.length === 2 && point.every(c => typeof c === "number" && Number.isFinite(c)) &&
    Math.abs(point[0]) <= 180 && Math.abs(point[1]) <= 90 && point.some(c => c !== 0);
}

function project(line: Coordinate[], point: Coordinate) {
  if (!validPoint(point) || line.length < 2 || !line.every(validPoint)) return null;
  // Local metre approximation used only for draft validation/order, never to
  // substitute/snap an officer's chosen coordinate.
  const y = 111_195;
  const x = y * Math.cos(point[1] * Math.PI / 180);
  let traveled = 0;
  const visits: { distance: number; along: number }[] = [];
  for (let i = 1; i < line.length; i++) {
    const [ax, ay] = [(line[i - 1][0] - point[0]) * x, (line[i - 1][1] - point[1]) * y];
    const [dx, dy] = [(line[i][0] - line[i - 1][0]) * x, (line[i][1] - line[i - 1][1]) * y];
    const len = Math.hypot(dx, dy);
    if (!len) continue;
    const fraction = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (len * len)));
    visits.push({ distance: Math.hypot(ax + fraction * dx, ay + fraction * dy), along: traveled + len * fraction });
    traveled += len;
  }
  const best = visits.reduce<(typeof visits)[number] | undefined>((closest, candidate) =>
    !closest || candidate.distance < closest.distance ? candidate : closest, undefined);
  if (!best || best.along < 2 || traveled - best.along < 2 ||
      visits.some(v => v.distance <= best.distance + 2 && Math.abs(v.along - best.along) > 50)) return null;
  return best;
}

export type TurnBindingSeed = { stepId: string; coordinate: Coordinate; source: "CONFIRMED" | "SAME_TRACE_SUGGESTION" };
export type DirectionalTurnBindingInput = {
  line: Coordinate[];
  guidance: readonly DetourGuidanceStep[];
  bindings: readonly TurnBindingSeed[];
};

/** Local-only bindings to existing guidance. No step creation, renumbering or line edits. */
export function createConfirmedTurnBindingEditor(
  routeId: string,
  inputs: Record<DetourTurnDirection, DirectionalTurnBindingInput>,
) {
  type Binding = TurnBindingSeed & { confirmed: boolean };
  const directions = ["FORWARD", "REVERSE"] as const;
  const states = Object.fromEntries(directions.map(direction => {
    const input = inputs[direction];
    const line = input.line.map(([lon, lat]): Coordinate => [lon, lat]);
    const bindings = new Map<string, Binding>();
    const ids = new Set<string>();
    const numbers = new Set<number>();
    const guidance = input.guidance.filter(step => {
      if (!step.id || ids.has(step.id) || numbers.has(step.number) || !Number.isSafeInteger(step.number) || step.number < 1) return false;
      ids.add(step.id); numbers.add(step.number); return true;
    }).map(step => ({ ...step })).sort((a, b) => a.number - b.number);
    for (const seed of input.bindings) {
      const candidate = project(line, seed.coordinate);
      const confirmed = seed.source === "CONFIRMED";
      // The adapter must only map an OSRM suggestion to a known step ID when
      // it can prove the same trace and maneuver identity; order alone is not proof.
      if (!ids.has(seed.stepId) || bindings.has(seed.stepId) || !candidate || candidate.distance > (confirmed ? 25 : 2)) continue;
      bindings.set(seed.stepId, { ...seed, coordinate: [...seed.coordinate], confirmed });
    }
    return [direction, { line, guidance, bindings, tentative: new Map<string, Binding>() }];
  })) as Record<DetourTurnDirection, { line: Coordinate[]; guidance: DetourGuidanceStep[]; bindings: Map<string, Binding>; tentative: Map<string, Binding> }>;

  return {
    guidance(direction: DetourTurnDirection) { return states[direction].guidance.map(step => ({ ...step })); },
    binding(direction: DetourTurnDirection, stepId: string) {
      const binding = states[direction].tentative.get(stepId) ?? states[direction].bindings.get(stepId);
      return binding ? { ...binding, coordinate: [...binding.coordinate] } : null;
    },
    hasTentative(direction: DetourTurnDirection, stepId: string) { return states[direction].tentative.has(stepId); },
    cancel(direction: DetourTurnDirection, stepId: string) { return states[direction].tentative.delete(stepId); },
    preview(direction: DetourTurnDirection, stepId: string, coordinate: Coordinate, explicitReplace = false) {
      const { line, guidance, bindings, tentative } = states[direction];
      const step = guidance.find(item => item.id === stepId);
      const old = tentative.get(stepId) ?? bindings.get(stepId);
      const place = project(line, coordinate);
      if (!step || (old?.confirmed && !explicitReplace) || !place || place.distance > 25) return false;
      for (const [otherId, other] of new Map([...bindings, ...tentative])) {
        if (otherId === stepId) continue;
        const otherStep = guidance.find(item => item.id === otherId);
        const otherPlace = project(line, other.coordinate);
        if (otherStep && otherPlace && (otherStep.number < step.number ? place.along <= otherPlace.along + 2 : place.along >= otherPlace.along - 2)) return false;
      }
      tentative.set(stepId, { stepId, coordinate: [...coordinate], source: "CONFIRMED", confirmed: false });
      return true;
    },
    confirm(direction: DetourTurnDirection, stepId: string) {
      const { bindings, guidance, tentative } = states[direction];
      const binding = tentative.get(stepId) ?? bindings.get(stepId);
      if (!binding || !guidance.some(step => step.id === stepId && step.instruction.trim())) return false;
      bindings.set(stepId, { ...binding, confirmed: true, source: "CONFIRMED" });
      tentative.delete(stepId);
      return true;
    },
    confirmed(direction: DetourTurnDirection): ConfirmedDetourTurnBatch {
      const { bindings, guidance, tentative } = states[direction];
      return {
        version: 1, routeId, direction, confirmation: "VERIFIED",
        turns: guidance.flatMap(step => {
          const binding = bindings.get(step.id);
          return binding?.confirmed && !tentative.has(step.id) ? [{ ...step, coordinate: [...binding.coordinate] }] : [];
        }),
      };
    },
  };
}
