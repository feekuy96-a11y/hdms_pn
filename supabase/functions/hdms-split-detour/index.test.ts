import { handle } from "./handler.ts";

Deno.test("Edge transport: unauthorized no fetch, four photos survive reopen, stale and failed upload isolated", async () => {
  const name = "HDMS_SPLIT_DETOUR_ACCESS_CODE";
  const code = "W".repeat(43);
  Deno.env.set(name, code);
  Deno.env.set("SUPABASE_URL", "https://synthetic.invalid");
  Deno.env.set("SUPABASE_SERVICE_ROLE_KEY", "synthetic-backend-key");
  type Saved = { start: { photoPath: string }; end: { photoPath: string }; roadSide: string };
  const details: Record<string, Saved> = {};
  const media = new Set<string>();
  let fetches = 0, revision = 0, failNextEnd = false;
  const fetchBefore = globalThis.fetch;
  const assert = (value: unknown, label: string) => { if (!value) throw new Error(label); };
  globalThis.fetch = async (resource, init) => {
    const req = new Request(resource, init);
    const path = new URL(req.url).pathname;
    fetches++;
    if (path.includes("/rpc/")) {
      const p = await req.json();
      const dir = p.p_direction;
      const previous = details[dir];
      if (dir) {
        if (p.p_expected !== revision) return Response.json({ error: "conflict" });
        const sibling = details[dir === "ab" ? "ba" : "ab"];
        if (sibling?.roadSide === p.p_details.roadSide) return Response.json({ error: "duplicate_road_side" });
        revision++;
        details[dir] = p.p_details;
      }
      return Response.json({ revision, details, previous, generation: "2026-12-02", directionMode: "TWO_WAY" });
    }
    if (path.includes("/object/sign/")) {
      const photo = path.split("hdms-split-detour-private/")[1];
      assert(media.has(photo), "must sign an existing object");
      return Response.json({ signedURL: "/object/sign/hdms-split-detour-private/" + photo + "?token=fixture" });
    }
    if (req.method === "DELETE") {
      const { prefixes } = await req.json();
      for (const prefix of prefixes) media.delete(prefix);
      return Response.json([]);
    }
    if (req.method === "POST" && path.includes("/object/")) {
      const photo = path.split("hdms-split-detour-private/")[1];
      if (failNextEnd && photo.endsWith("/end")) return Response.json({ message:"failure" }, { status: 500 });
      media.add(photo);
      return Response.json({ Key: photo });
    }
    throw new Error("unexpected synthetic request: " + req.method + " " + path);
  };
  try {
    const call = (body: unknown, authorized = true) => handle(new Request("http://127.0.0.1", {
      method: "POST", body: JSON.stringify(body), headers: authorized ? { "x-hdms-staff-code": code } : {},
    }));
    const detourId = "D-synthetic";
    const read = { action: "read", detourId };
    const denied = await call(read, false);
    assert(denied.status === 401 && fetches === 0, "code must fail closed before any upstream call");
    const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO8Z6RYAAAAASUVORK5CYII=";
    const newPhoto = { mimeType: "image/png", dataBase64: png };
    const save = (direction: string, expectedRevision: number, a: number, b: number, roadSide = direction === "ab" ? "left" : "right") => ({
      action: "save", detourId, direction, expectedRevision,
      details: { start: { coord: [a,6.8], newPhoto }, end: { coord: [b,6.9], newPhoto },
        line: [[a,6.8],[b,6.9]], roadSide },
    });
    assert((await call(save("ab",0,101.1,101.2))).ok, "AB save");
    assert((await call(save("ba",0,101.21,101.11))).status === 409, "stale BA rejected");
    const duplicate = await call(save("ba",1,101.21,101.11,"left"));
    assert(duplicate.status === 409 && (await duplicate.json()).error === "duplicate_road_side" && media.size === 2,
      "duplicate side rejects and cleans only new candidates");
    failNextEnd = true;
    assert((await call(save("ba",1,101.21,101.11))).status === 502 && media.size === 2 && revision === 1,
      "second-stage failure removes candidates without changing AB/DB");
    failNextEnd = false;
    assert((await call(save("ba",1,101.21,101.11))).ok, "BA save");
    const reopened = await (await call(read)).json();
    assert(reopened.revision === 2, "reopened revision");
    assert(reopened.details.ab.roadSide === "left" && reopened.details.ba.roadSide === "right",
      "preserves actual road side separately from direction");
    const pairs = [reopened.details.ab.start,reopened.details.ab.end,reopened.details.ba.start,reopened.details.ba.end];
    assert(new Set(pairs.map((x) => x.url)).size === 4 && media.size === 4, "four private signed URLs");
    assert(pairs.every((x) => !x.photoPath), "no internal paths in response fields");
  } finally {
    globalThis.fetch = fetchBefore;
    for (const key of [name,"SUPABASE_URL","SUPABASE_SERVICE_ROLE_KEY"]) Deno.env.delete(key);
  }
});
