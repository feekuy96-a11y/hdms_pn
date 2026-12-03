import { createContext } from "react";

export type DraftMapCoord = [number, number];
export type DraftPick = { lat: number; lon: number; mode: string; ts: number };
export type DraftVertex =
  | { kind: "move" | "insert"; index: number; coord: DraftMapCoord }
  | { kind: "delete"; index: number };
export type DraftMapOverlay = {
  channel: "primary" | "reverse";
  line: DraftMapCoord[];
  markers: Array<{ lat: number; lon: number; label: string; mode: string }>;
  vertex: (event: DraftVertex) => void;
  clickDeletes: boolean;
  holdTouchVertexRedraw?: boolean;
};
export const localDraftPickMode = "DIVIDED_LOCAL_DRAFT_POINT";
export const DividedDraftMapContext = createContext<{
  picked: DraftPick | null;
  mode: string | null;
  setMode: (mode: string | null) => void;
  setOverlay: (overlay: DraftMapOverlay | null) => void;
} | null>(null);
