(() => {
  if (window.parent === window) return;
  const channel = "hdms-longdo-osm-v3";
  const origin = "https://feekuy96-a11y.github.io";
  document.body.dataset.embedded = "yes";
  const host = document.getElementById("map");
  const query = new URLSearchParams(location.search).getAll("profile");
  const profile = query.length === 0 ? "osm" : query.length === 1 ? query[0] : "";
  if (!["osm", "political", "traffic"].includes(profile)) return;
  const send = (type) => window.parent.postMessage({ channel, type, profile }, origin);
  let started = false;
  let map;
  let live = false;
  let ready = false;
  let view;
  let camera;
  const apply = () => {
    if (!map || !ready || !view) return;
    const next = { lon: ((view.lon + 180) % 360 + 360) % 360 - 180,
      lat: Math.max(-85, Math.min(85, view.lat)), zoom: Math.max(0, view.zoom - 1),
      w: host.clientWidth, h: host.clientHeight };
    if (!camera || camera.w !== next.w || camera.h !== next.h) map.resize();
    if (!camera || camera.zoom !== next.zoom) map.zoom(next.zoom, false);
    if (!camera || camera.lon !== next.lon || camera.lat !== next.lat) map.location({ lon: next.lon, lat: next.lat }, false);
    camera = next;
  };
  function start(browserKey) {
    if (!/^[A-Za-z0-9_-]{16,128}$/.test(browserKey)) return send("failed");
    const canvas = document.createElement("canvas");
    const gl = canvas.getContext("webgl2");
    if (!gl) return send("failed");
    gl.getExtension("WEBGL_lose_context")?.loseContext();

    const src = new URL("https://api.longdo.com/map3/");
    src.searchParams.set("key", browserKey);
    const script = document.createElement("script");
    script.src = src.href;
    script.onerror = () => send("failed");
    script.onload = () => {
      try {
        const sdk = window.longdo;
        const base = profile === "political" ? sdk?.Layers?.POLITICAL : sdk?.Layers?.OSM;
        if (!base || !sdk.EventName?.Ready || !sdk.EventName?.Idle || (profile === "traffic" && !sdk.Layers.TRAFFIC)) return send("failed");
        let trafficVerified = profile !== "traffic";
        map = new sdk.Map({ placeholder: host, layer: base,
          zoom: Math.max(0, view.zoom - 1), location: { lon: view.lon, lat: view.lat },
          input: false, lastView: false, language: "th", ui: sdk.UiComponent?.None, canvasContextAttributes: {preserveDrawingBuffer:true} });
        const verifyPaint = () => {
          if (!ready || !trafficVerified || live || !host.querySelector("canvas")) return;
          const renderedCanvas = host.querySelector("canvas");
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
          } catch { return send("failed"); }
          const x = host.clientWidth / 2, y = host.clientHeight / 2;
          let lngDelta;
          try {
            lngDelta = Math.abs(map.location({x:x+16,y}).lon - map.location({x:x-16,y}).lon);
          } catch { return; }
          const expected = 32 * 360 / (256 * 2 ** view.zoom);
          if (!Number.isFinite(lngDelta) || Math.abs(lngDelta - expected) > 0.08 * expected) return;
          live = true;
          send("painted");
        };
        map.Event.bind(sdk.EventName.Ready, () => {
          if (ready) return;
          if (profile === "traffic") {
            try {
              map.Layers.add(sdk.Layers.TRAFFIC);
              trafficVerified = map.Layers.list().includes(sdk.Layers.TRAFFIC);
              if (!trafficVerified) return send("failed");
            } catch { return send("failed"); }
          }
          ready = true;
          apply();
          const sampling = setInterval(() => { if (live) clearInterval(sampling); else verifyPaint(); }, 150);
          setTimeout(() => clearInterval(sampling), 20_000);
        });
        map.Event.bind(sdk.EventName.Idle, verifyPaint);
        host.addEventListener("webglcontextlost", () => send("failed"), { capture: true });
      } catch { send("failed"); }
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
