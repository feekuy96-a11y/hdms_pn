import { expect, test } from "@playwright/test";
import { placeArrowsOnLine } from "../../components/map/longdo-arrow-layer";

test("a segment crossing the view keeps its reverse arrows when both endpoints are outside", () => {
  const placed: { lng: number; html: string }[] = [];
  const drawnClip = [{ x: 0, y: 50 }, { x: 300, y: 50 }];
  const L = {
    bounds: () => ({}),
    LineUtil: { clipSegment: () => drawnClip },
    divIcon: ({ html }: { html: string }) => html,
    marker: ([, lng]: [number, number], { icon }: { icon: string }) => ({
      addTo: () => placed.push({ lng, html: icon }),
    }),
  };
  const map = {
    getZoom: () => 12,
    latLngToContainerPoint: ([lat, lng]: [number, number]) => ({ x: lng * 10, y: lat * 10 }),
    containerPointToLatLng: ({ x, y }: { x: number; y: number }) => ({ lat: y / 10, lng: x / 10 }),
  };
  const viewport = {
    contains: ([lat, lng]: [number, number]) => lat >= 0 && lat <= 10 && lng >= 0 && lng <= 30,
    intersects: () => true,
    getNorthWest: () => [10, 0],
    getSouthEast: () => [0, 30],
  };
  const count = { count: 0 };
  placeArrowsOnLine(L, map, {}, [[-5, 5], [35, 5]], "REVERSE", "#000", 12, 100, null, viewport, count);
  expect(count.count).toBe(3);
  expect(placed.map(arrow => Number(arrow.lng.toFixed(2)))).toEqual([5.5, 15.5, 25.5]);
  expect(placed.every(arrow => arrow.html.includes("rotate(180.0deg)"))).toBe(true);
});
