"use client";

export type SplitDetourDirection = "ab" | "ba";
export type SplitDetourPoint = [lng: number, lat: number];
export type SplitDetourPhotoMime = "image/jpeg" | "image/png" | "image/webp";
export type SplitDetourPhotoInput = { mimeType: SplitDetourPhotoMime; dataBase64: string };
export type SplitDetourArea = { subdistrict?: string; district?: string; province?: string };
type Endpoint = { coord: SplitDetourPoint; caption?: string };
type SavedEndpoint = Endpoint & { url?: string; photoCoord?: SplitDetourPoint; area?: SplitDetourArea };
type EndpointInput = Endpoint & { newPhoto?: SplitDetourPhotoInput; keepPhoto?: true; photoCoord?: SplitDetourPoint | null; area?: SplitDetourArea | null };
type DirectionDetails<T> = {
  start: T;
  end: T;
  line: SplitDetourPoint[];
  routeNote?: string;
  guidance?: string;
  roadSide?: "left" | "right";
};
type TravelExtras = { durationMinutes: number; surfaceCondition: string; googleMapsUrl: string };
export type SplitDetourSavedDirection = DirectionDetails<SavedEndpoint> & Partial<TravelExtras>;
export type SplitDetourDirectionInput = DirectionDetails<EndpointInput> & { [K in keyof TravelExtras]?: TravelExtras[K] | null };
export class SplitDetourApiError extends Error {
  constructor(public readonly status: number, message: string) {
    super(message);
    this.name = "SplitDetourApiError";
  }
}

export async function encodeSplitDetourPhoto(file: File): Promise<SplitDetourPhotoInput> {
  const mimeType = file.type;
  if (mimeType !== "image/jpeg" && mimeType !== "image/png" && mimeType !== "image/webp") {
    throw new SplitDetourApiError(400, "เลือกรูป PNG, JPEG หรือ WebP");
  }
  if (file.size <= 0 || file.size > 2 * 1024 * 1024) {
    throw new SplitDetourApiError(413, "รูปภาพต้องมีขนาดไม่เกิน 2 MB");
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  const chunks: string[] = [];
  for (let i = 0; i < bytes.length; i += 8192) chunks.push(String.fromCharCode(...bytes.subarray(i, i + 8192)));
  return { mimeType, dataBase64: btoa(chunks.join("")) };
}
