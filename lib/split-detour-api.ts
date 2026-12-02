"use client";

export type SplitDetourDirection = "ab" | "ba";
export type SplitDetourPoint = [lng: number, lat: number];
export type SplitDetourPhotoMime = "image/jpeg" | "image/png" | "image/webp";
export type SplitDetourPhotoInput = { mimeType: SplitDetourPhotoMime; dataBase64: string };
type Endpoint = { coord: SplitDetourPoint; caption?: string };
type SavedEndpoint = Endpoint & { url?: string };
type EndpointInput = Endpoint & { newPhoto?: SplitDetourPhotoInput; keepPhoto?: true };
type DirectionDetails<T> = {
  start: T;
  end: T;
  line: SplitDetourPoint[];
  routeNote?: string;
  guidance?: string;
  roadSide?: "left" | "right";
};
export type SplitDetourSavedDirection = DirectionDetails<SavedEndpoint>;
export type SplitDetourDirectionInput = DirectionDetails<EndpointInput>;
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
