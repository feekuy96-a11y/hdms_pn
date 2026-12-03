import { readPublicConfirmedTurns, type PublishedTurnContext } from "../../lib/public-confirmed-turn-projection";
import type { DetourRoute } from "../../db/default-data";
import type { Map as LeafletMap } from "leaflet";

type Scope = Pick<PublishedTurnContext, "routeId" | "direction" | "revision">;
type Batch = NonNullable<ReturnType<typeof readPublicConfirmedTurns>>;

export type PublicFocusTurnsSource = {
  /** A public snapshot authority independent of the marker response. No lookup by draft ID. */
  scopeFor: (detour: DetourRoute, direction: Scope["direction"]) => PublishedTurnContext | null;
  /** No cache/offline fallback. Must surface unavailability, non-current or revoked data as null. */
  readFresh: (scope: Scope, signal: AbortSignal) => Promise<unknown>;
  /** The renderer owns only its own read-only layer/rows and returns synchronous teardown. */
  mount: (map: LeafletMap, batch: Batch) => () => void;
};

export type FocusTurnLifecycle = {
  enabled: boolean;
  current: PublishedTurnContext;
  readFresh: PublicFocusTurnsSource["readFresh"];
  mount: (batch: Batch) => () => void;
  online: () => boolean;
  onInvalidate: (cb: () => void) => () => void;
  startLease: (cb: () => void) => () => void;
};

export const PUBLIC_FOCUS_TURN_LEASE_MS = 12_000;

/** Isolated lifecycle for one immutable public scope. No retry, cache, continuation or fallback. */
export function attachPublicFocusTurnLifecycle(options: FocusTurnLifecycle): () => void {
  if (!options.enabled || !options.online() || options.current.state !== "PUBLISHED" || !Array.isArray(options.current.guidance) ||
      !/^[\w-]{1,64}$/.test(options.current.routeId) || !/^[a-f0-9]{64}$/.test(options.current.revision) ||
      (options.current.direction !== "FORWARD" && options.current.direction !== "REVERSE")) return () => {};
  const controller = new AbortController();
  const current = { ...options.current, guidance: options.current.guidance.map(step => ({ ...step })) };
  let removeLayer: (() => void) | undefined;
  let stopListening = () => {};
  let stopLease = () => {};
  const invalidate = () => {
    if (controller.signal.aborted) return;
    controller.abort();
    stopListening();
    stopLease();
    removeLayer?.();
    removeLayer = undefined;
  };
  stopListening = options.onInvalidate(invalidate);
  if (controller.signal.aborted) { stopListening(); return invalidate; }
  stopLease = options.startLease(invalidate);
  if (controller.signal.aborted) { stopLease(); return invalidate; }
  void (async () => {
    try {
      if (controller.signal.aborted) return;
      const { routeId, direction, revision } = current;
      const data = await options.readFresh({ routeId, direction, revision }, controller.signal);
      if (controller.signal.aborted || !options.online()) return;
      const batch = readPublicConfirmedTurns(data, current, "FOCUS");
      if (batch) {
        const dispose = options.mount(batch);
        if (controller.signal.aborted) dispose();
        else removeLayer = dispose;
      }
    } catch {
      // A transport or renderer failure cannot fall back to older coordinates.
      invalidate();
    }
  })();
  return invalidate;
}
