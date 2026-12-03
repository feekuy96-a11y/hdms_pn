(() => {
  if (window.parent === window) return;
  const channel = "hdms-longdo-osm-v3";
  const origin = "https://feekuy96-a11y.github.io";
  document.body.dataset.embedded = "yes";
  const host = document.getElementById("map");
  const query = new URLSearchParams(location.search).getAll("profile");
  const profile = query.length === 0 ? "osm" : query.length === 1 ? query[0] : "";
  if (!["osm", "political", "traffic"].includes(profile)) return;
  const send = (type, reason) => window.parent.postMessage({ channel, type, profile, ...(reason ? { reason } : {}) }, origin);
  let started = false;
  let map;
  let live = false;
  let failed = false;
  let stopTraffic = () => {};
  let trafficIdle = false;
  const fail = (reason) => {
    if (failed) return;
    failed = true;
    try { stopTraffic(); } finally { send("failed", reason); }
  };
  let ready = false;
  let view;
  let camera;
  const apply = () => {
    if (!map || !ready || !view) return;
    const next = { lon: ((view.lon + 180) % 360 + 360) % 360 - 180,
      lat: Math.max(-85, Math.min(85, view.lat)), zoom: Math.max(0, view.zoom - 1),
      w: host.clientWidth, h: host.clientHeight };
    if (!camera || Object.keys(next).some((key) => camera[key] !== next[key])) trafficIdle = false;
    if (!camera || camera.w !== next.w || camera.h !== next.h) map.resize();
    if (!camera || camera.zoom !== next.zoom) map.zoom(next.zoom, false);
    if (!camera || camera.lon !== next.lon || camera.lat !== next.lat) map.location({ lon: next.lon, lat: next.lat }, false);
    camera = next;
  };
  function start(browserKey) {
    if (!/^[A-Za-z0-9_-]{16,128}$/.test(browserKey)) return fail("invalid-init");
    const canvas = document.createElement("canvas");
    try {
      const gl = canvas.getContext("webgl2");
      if (!gl) return fail("webgl2-unavailable");
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    } catch { return fail("webgl2-unavailable"); }

    const src = new URL("https://api.longdo.com/map3/");
    src.searchParams.set("key", browserKey);
    const script = document.createElement("script");
    script.src = src.href;
    script.onerror = () => fail("sdk-script-load");
    script.onload = () => {
      try {
        const sdk = window.longdo;
        const base = profile === "political" ? sdk?.Layers?.POLITICAL : sdk?.Layers?.OSM;
        if (!base || !sdk.EventName?.Ready || !sdk.EventName?.Idle || (profile === "traffic" && !sdk.Layers.TRAFFIC)) return fail("sdk-unavailable");
        map = new sdk.Map({ placeholder: host, layer: base,
          zoom: Math.max(0, view.zoom - 1), location: { lon: view.lon, lat: view.lat },
          input: false, lastView: false, language: "th", ui: sdk.UiComponent?.None, canvasContextAttributes: {preserveDrawingBuffer:true} });
        let trafficRenderer;
        let trafficAdded = false;
        let trafficTile = false;
        // A usable tile can legitimately contain no traffic lines in this viewport.
        // Metadata/visibility events, layer IDs or a base-only canvas alone cannot prove the traffic source loaded.
        const onTrafficSource = (event) => {
          // MapLibre 5.7 emits a successful tile event with tile/coord but no sourceDataType.
          if (trafficAdded && event.sourceId === "traffic" && event.tile &&
              (event.sourceDataType === undefined || event.sourceDataType === "content")) {
            trafficTile = true;
          }
        };
        const onTrafficRendererIdle = () => {
          if (!trafficAdded || !trafficTile) return;
          trafficIdle = true;
          verifyPaint();
        };
        const connectTrafficRenderer = () => {
          if (trafficRenderer) return true;
          let renderer;
          // Longdo may expose MapLibre only after Ready, during the existing window.
          try { renderer = map.Renderer; } catch { return false; }
          if (!renderer || ["on", "off", "isStyleLoaded", "isSourceLoaded", "getSource", "getLayer"].some(
            method => typeof renderer[method] !== "function")) return false;
          trafficRenderer = renderer;
          stopTraffic = () => {
            renderer.off("sourcedata", onTrafficSource);
            renderer.off("idle", onTrafficRendererIdle);
            stopTraffic = () => {};
          };
          renderer.on("sourcedata", onTrafficSource);
          renderer.on("idle", onTrafficRendererIdle);
          return true;
        };
        const verifyPaint = () => {
          if (!ready || failed || live) return;
          if (profile === "traffic") {
            try {
              if (!connectTrafficRenderer()) return;
              // SDK Ready is not MapLibre style readiness. Add only after genuine base style readiness.
              if (!trafficAdded) {
                if (!trafficRenderer.isStyleLoaded()) return;
                trafficAdded = true; // guard before add(), which may emit events synchronously
                map.Layers.add(sdk.Layers.TRAFFIC);
                return;
              }
              if (!trafficIdle || !trafficTile || !trafficRenderer.isStyleLoaded() ||
                  !trafficRenderer.getSource("traffic") || !trafficRenderer.isSourceLoaded("traffic") ||
                  trafficRenderer.getLayer("traffic-forward")?.source !== "traffic" ||
                  trafficRenderer.getLayer("traffic-reverse")?.source !== "traffic") return;
            } catch { return fail("paint-check-error"); }
          }
          const renderedCanvas = host.querySelector("canvas");
          if (!renderedCanvas) return;
          const sample = document.createElement("canvas");
          sample.width = 40; sample.height = 30;
          const ctx = sample.getContext("2d", {willReadFrequently:true});
          if (!ctx || !renderedCanvas.width || !renderedCanvas.height) return;
          try {
            ctx.drawImage(renderedCanvas, 0, 0, 40, 30);
            const data = ctx.getImageData(0, 0, 40, 30).data;
            const distinct = new Set();
            for (let i = 0; i < data.length; i += 4) {
              if (data[i+3] > 200) distinct.add(`${data[i] >> 4},${data[i+1] >> 4},${data[i+2] >> 4}`);
            }
            if (distinct.size < 4) return;
          } catch { return fail("paint-check-error"); }
          const x = host.clientWidth / 2, y = host.clientHeight / 2;
          let lngDelta;
          try {
            lngDelta = Math.abs(map.location({x:x+16,y}).lon - map.location({x:x-16,y}).lon);
          } catch { return; }
          const expected = 32 * 360 / (256 * 2 ** view.zoom);
          if (!Number.isFinite(lngDelta) || Math.abs(lngDelta - expected) > 0.08 * expected) return;
          live = true;
          stopTraffic();
          send("painted");
        };
        map.Event.bind(sdk.EventName.Ready, () => {
          if (ready) return;
          ready = true;
          apply();
          const sampling = setInterval(() => { if (live || failed) clearInterval(sampling); else verifyPaint(); }, 150);
          setTimeout(() => {
            clearInterval(sampling);
            if (profile === "traffic" && !live) fail("paint-unconfirmed");
          }, 20_000);
        });
        map.Event.bind(sdk.EventName.Idle, verifyPaint);
        host.addEventListener("webglcontextlost", () => fail("webgl-context-lost"), { capture: true });
      } catch { fail("sdk-init"); }
    };
    document.head.append(script);
  }
  window.addEventListener("message", (event) => {
    const data = event.data;
    if (event.origin !== origin || event.source !== window.parent || data?.channel !== channel) return;
    if (![data.lat, data.lon, data.zoom].every(Number.isFinite)) return;
    if (data.type === "init" && !started && (data.profile ?? "osm") === profile) { started = true; view = data; start(data.key); }
    if (data.type === "view" && started) { view = data; apply(); }
  });
  send("listen");
})();
