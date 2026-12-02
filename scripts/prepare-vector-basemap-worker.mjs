import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const out = fileURLToPath(new URL("../public/_generated/maplibre-basemap/", import.meta.url));
rmSync(out, { recursive: true, force: true });
if (process.env.NEXT_PUBLIC_HDMS_LONGDO_VECTOR_BASEMAPS_ENABLED === "1") {
  const manifest = createRequire(import.meta.url).resolve("maplibre-gl/package.json");
  const { version, license } = JSON.parse(readFileSync(manifest, "utf8"));
  if (version !== "6.9.0" || license !== "BSD-3-Clause") throw new Error("Review the pinned MapLibre worker");
  const dist = join(dirname(manifest), "dist");
  const worker = readFileSync(join(dist, "maplibre-gl-worker.mjs"), "utf8");
  const from = '"./maplibre-gl-shared.mjs"';
  if (worker.split(from).length !== 2) throw new Error("Unexpected worker layout");
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, "maplibre-gl-worker.js"), worker.replace(from, '"./maplibre-gl-shared.js"'));
  copyFileSync(join(dist, "maplibre-gl-shared.mjs"), join(out, "maplibre-gl-shared.js"));
  copyFileSync(join(dirname(manifest), "LICENSE.txt"), join(out, "LICENSE.txt"));
}
