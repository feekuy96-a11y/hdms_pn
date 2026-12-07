import { cleanEndpointJpeg } from "./endpoint-jpeg.ts";

type Direction = "forward" | "reverse";
type Endpoint = "start" | "end";
type Access = "read" | "save";
type PreparedPhotos = Record<Endpoint, string | null>;
type Dependencies<Route> = {
  // Only a server-validated, workspace-scoped authorization may return true.
  authorize(request: Request, direction: Direction, access: Access): Promise<boolean>;
  parseRoute(value: unknown): Route | null;
  save(direction: Direction, expectedRevision: number, route: Route, photos: PreparedPhotos): Promise<unknown>;
  read(direction: Direction, revision: number, endpoint: Endpoint): Promise<Uint8Array | null>;
};

const isDirection = (value: unknown): value is Direction => value === "forward" || value === "reverse";
const isRevision = (value: unknown, min: number): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= min && value <= 2147483647;
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** Internal operation seam. The eventual HTTP caller must cap request bytes before parsing JSON. */
export function bindPrivateSplitMedia<Route>(deps: Dependencies<Route>) {
  async function allowed(request: Request, direction: Direction, operation: Access) {
    try { return await deps.authorize(request, direction, operation) === true; }
    catch { return false; }
  }
  return {
    async submit(request: Request, input: unknown) {
      if (!object(input) || !isDirection(input.direction) || !isRevision(input.expectedRevision, 0) ||
          input.expectedRevision === 2147483647) return { status: 400 };
      if (!await allowed(request, input.direction, "save")) return { status: 403 };
      const route = deps.parseRoute(input.value);
      if (route === null || !object(input.photos) || Object.keys(input.photos).length !== 2 ||
          !Object.hasOwn(input.photos, "start") || !Object.hasOwn(input.photos, "end")) return { status: 400 };
      let photos: PreparedPhotos;
      try {
        photos = {
          start: input.photos.start === null ? null : cleanEndpointJpeg(input.photos.start),
          end: input.photos.end === null ? null : cleanEndpointJpeg(input.photos.end),
        };
      } catch { return { status: 400 }; }
      // The storage adapter must compare the route revision and write both slots atomically.
      return { status: 200, receipt: await deps.save(input.direction, input.expectedRevision, route, photos) };
    },
    async photo(request: Request, direction: unknown, revision: unknown, endpoint: unknown) {
      if (!isDirection(direction) || !isRevision(revision, 1) ||
          (endpoint !== "start" && endpoint !== "end")) return { status: 400 };
      if (!await allowed(request, direction, "read")) return { status: 403 };
      const bytes = await deps.read(direction, revision, endpoint);
      return bytes ? { status: 200, bytes } : { status: 404 };
    },
  };
}
