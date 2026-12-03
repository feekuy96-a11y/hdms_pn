const sources = {
  "/qa/focus-turns/": ["text/html; charset=utf-8", "tests/qa/focus-turns/index.html"],
  "/qa/focus-turns/editor/": ["text/html; charset=utf-8", "tests/qa/focus-turns/index.html"],
  "/qa/focus-turns/editor.js": ["application/javascript", "tests/qa/focus-turns/editor.js"],
  "/qa/focus-turns/editor-module.js": ["application/javascript", "components/map/confirmed-detour-turn-editor.ts"],
  "/qa/focus-turns/demo.js": ["application/javascript", "tests/qa/focus-turns/demo.js"],
  "/qa/focus-turns/module.js": ["application/javascript", "components/map/confirmed-detour-turns.ts"],
  "/qa/focus-turns/module.css": ["text/css", "components/map/confirmed-detour-turns.css"],
  "/qa/focus-turns/leaflet.js": ["application/javascript", "node_modules/leaflet/dist/leaflet.js"],
  "/qa/focus-turns/leaflet.css": ["text/css", "node_modules/leaflet/dist/leaflet.css"],
};

async function createFocusTurnsQaServer() {
  const [{ createServer }, { readFile }, { resolve }, { default: ts }] = await Promise.all([
    import("node:http"), import("node:fs/promises"), import("node:path"), import("typescript"),
  ]);
  const root = resolve(__dirname, "../../..");
  return createServer(async (req, res) => {
    const path = new URL(req.url, "http://localhost").pathname;
    if (req.method !== "GET" || !Object.hasOwn(sources, path)) {
      res.writeHead(404); res.end(); return;
    }
    const [type, source] = sources[path];
    try {
      const content = await readFile(resolve(root, source), "utf8");
      const body = source.endsWith(".ts") ? ts.transpileModule(content, {
        compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
      }).outputText : content;
      res.writeHead(200, {
        "content-type": type, "x-robots-tag": "noindex, nofollow", "cache-control": "no-store",
        "content-security-policy": "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'none'",
      });
      res.end(body);
    } catch { res.writeHead(404); res.end(); }
  });
}
module.exports = { createFocusTurnsQaServer };
if (require.main === module) {
  void createFocusTurnsQaServer().then(server =>
    server.listen(Number(process.env.PORT || 3978), "127.0.0.1", () =>
      console.log(`http://127.0.0.1:${process.env.PORT || 3978}/qa/focus-turns/`)));
}
