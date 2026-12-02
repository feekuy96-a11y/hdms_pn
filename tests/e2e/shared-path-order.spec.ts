import { expect, test } from "@playwright/test";
import type { LayerGroup, Map, Path } from "leaflet";
import { installSharedPathOrder } from "../../components/map/shared-path-order";

test("shared canvas paints and hits the same foreground path after independent redraws", async ({ page, isMobile }) => {
  await page.setContent('<div id="order-map" style="width:300px;height:360px"></div>');
  await page.addStyleTag({ path: require.resolve("leaflet/dist/leaflet.css") });
  await page.addScriptTag({ path: require.resolve("leaflet") });
  await page.addScriptTag({ content: `window.installPathOrder = ${installSharedPathOrder.toString()};` });
  await page.evaluate(() => {
    const w = window as unknown as {
      L: typeof import("leaflet");
      installPathOrder: (map: Map, path: typeof Path, groups: LayerGroup[]) => () => void;
      addOrderPath: (name: string) => void;
      clearOrderPath: (name: string) => void;
      pathClick: string;
    };
    const L = w.L;
    const map = L.map("order-map", { center: [6.84, 101.23], zoom: 13, renderer: L.canvas(), zoomControl: false });
    const groups = Object.fromEntries(["road", "detour", "flood", "focus", "draft"].map(name => [name, L.layerGroup().addTo(map)]));
    w.installPathOrder(map, L.Path, [groups.detour, groups.flood, groups.focus, groups.draft]);
    const color: Record<string, string> = { road: "#0000ff", detour: "#ffff00", flood: "#ff0000", focus: "#ff00ff", draft: "#00ff00" };
    w.addOrderPath = name => {
      L.polyline([[6.84, 101.21], [6.84, 101.25]], { color: color[name], weight: 14, opacity: 1 })
        .on("click", () => { w.pathClick = name; }).addTo(groups[name]);
    };
    w.clearOrderPath = name => { groups[name].clearLayers(); };
    // Redraw in deliberately reversed order, like an independent route update.
    for (const name of ["draft", "focus", "flood", "detour", "road"]) w.addOrderPath(name);
  });
  const map = page.locator("#order-map");
  const assertTop = async (name: string, rgb: number[]) => {
    await expect(map.locator("canvas")).toHaveCount(1);
    await expect.poll(() => map.locator("canvas").evaluate(canvas => {
      const stage = canvas.parentElement!.parentElement!.parentElement!;
      const home = stage.getBoundingClientRect();
      const rect = canvas.getBoundingClientRect();
      const bitmap = canvas as HTMLCanvasElement;
      const x = (home.x + 150 - rect.x) * bitmap.width / rect.width;
      const y = (home.y + 180 - rect.y) * bitmap.height / rect.height;
      const data = bitmap.getContext("2d")!.getImageData(x, y, 1, 1).data;
      return Array.from(data).slice(0, 3);
    })).toEqual(rgb);
    if (isMobile) await map.tap({ position: { x: 150, y: 180 } });
    else await map.click({ position: { x: 150, y: 180 } });
    expect(await page.evaluate(() => (window as unknown as { pathClick: string }).pathClick)).toBe(name);
  };
  for (const [name, rgb] of [
    ["draft", [0, 255, 0]], ["focus", [255, 0, 255]], ["flood", [255, 0, 0]], ["detour", [255, 255, 0]], ["road", [0, 0, 255]],
  ] as const) {
    await assertTop(name, [...rgb]);
    await page.evaluate(layer => (window as unknown as { clearOrderPath: (name: string) => void }).clearOrderPath(layer), name);
  }
});
