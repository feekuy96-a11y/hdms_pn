// Manual server-side command. Never import this file into /admin or a public web bundle.
const key = process.env.HDMS_LONGDO_FIRST_ROUTE_KEY;
if (!process.argv.includes("--run-once") || !key) {
  console.error("Set HDMS_LONGDO_FIRST_ROUTE_KEY on the server, then pass --run-once.");
  process.exitCode = 2;
} else {
  const url = new URL("https://api.longdo.com/RouteService/geojson/route");
  url.search = new URLSearchParams({
    flon: "101.489036", flat: "6.852032",
    tlon: "101.451627", tlat: "6.781709",
    mode: "d", type: "1", maxresult: "1", locale: "th", key,
  }).toString();

  try {
    const response = await fetch(url, {
      method: "GET", redirect: "error", cache: "no-store",
      signal: AbortSignal.timeout(10000),
      headers: { Accept: "application/geo+json, application/json" },
    });
    if (!response.ok) {
      console.error(JSON.stringify({ http: response.status, error: "longdo_http_error" }));
      process.exitCode = 1;
    } else {
      const payload = await response.json();
      const route = Array.isArray(payload) && payload.length === 1 ? payload[0] : payload;
      const lines = route?.type === "FeatureCollection" && Array.isArray(route.features)
        ? route.features.filter(f => f?.geometry?.type === "LineString" && Array.isArray(f.geometry.coordinates))
        : [];
      const points = lines.reduce((n, f) => n + f.geometry.coordinates.length, 0);
      const summary = route?.properties ?? route?.meta ?? route;
      const supplied = v => typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null;
      console.log(JSON.stringify({ http: response.status, source: "Longdo", direction: "A→B", points,
        distanceMeters: points ? supplied(summary?.distance) : null,
        timeSeconds: points ? supplied(summary?.interval) : null }));
      if (!points) process.exitCode = 1;
    }
  } catch {
    // A request may already have reached Longdo. Never retry or print the URL/key.
    console.error("No usable response. No retry was attempted.");
    process.exitCode = 1;
  }
}
