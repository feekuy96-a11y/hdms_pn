import type { Layer, LayerEvent, LayerGroup, Map, Path } from "leaflet";

/** Keep visual and click precedence identical in the one shared path renderer. */
export function installSharedPathOrder(
  map: Map,
  PathLayer: typeof Path,
  orderedForegroundGroups: readonly LayerGroup[],
): () => void {
  let queuedFrame: number | undefined;
  const raisePath = (layer: Layer) => {
    if (layer instanceof PathLayer) layer.bringToFront();
  };
  const schedule = ({ layer }: LayerEvent) => {
    if (!(layer instanceof PathLayer) || queuedFrame !== undefined) return;
    // Leaflet emits layeradd while groups and redraw effects are still being
    // populated; settle the whole batch once before painting or hit-testing it.
    queuedFrame = requestAnimationFrame(() => {
      queuedFrame = undefined;
      for (const group of orderedForegroundGroups) group.eachLayer(raisePath);
    });
  };
  map.on("layeradd", schedule);
  return () => {
    map.off("layeradd", schedule);
    if (queuedFrame !== undefined) cancelAnimationFrame(queuedFrame);
  };
}
