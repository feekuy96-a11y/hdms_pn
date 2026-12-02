import type { SplitDetourArea } from "@/lib/split-detour-api";
import type { DraftMapCoord } from "./divided-detour-local-map";

export type DividedDetourDirection = "ab" | "ba";
export type DividedDetourEndpoint = "start" | "end";
export type DividedDetourEndpointDraft = { url?: string; file?: File; caption?: string; photoCoord?: DraftMapCoord; area?: SplitDetourArea };

export type DividedDetourDirectionDraft = {
  // Travel-order [lon, lat]; 'start' is point B in direction 'ba'.
  start: DraftMapCoord;
  end: DraftMapCoord;
  line: DraftMapCoord[];
  endpoints: Partial<Record<DividedDetourEndpoint, DividedDetourEndpointDraft>>;
  routeNote?: string;
  guidance?: string;
  roadSide?: "left" | "right";
  durationMinutes?: number;
  surfaceCondition?: string;
  googleMapsUrl?: string;
};

export type DividedDetourDirectionSaveResult = { ok: true } | { ok: false; message: string };

export type DividedDetourDirectionPersistence = {
  /** Authorized host supplies only data for the current detour; re-seed after a confirmed save. */
  metadataFields?: boolean;
  drafts: Partial<Record<DividedDetourDirection, DividedDetourDirectionDraft>>;
  /** Receives the complete replacement for one direction only. Missing photos mean clear that endpoint's photo. */
  saveDirection: (direction: DividedDetourDirection, draft: DividedDetourDirectionDraft) => Promise<DividedDetourDirectionSaveResult>;
};
