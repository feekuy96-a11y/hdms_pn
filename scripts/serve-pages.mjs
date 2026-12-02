import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { resolve, extname, sep } from "node:path";
import { createLocalSplitDetourProxy } from "./local-split-detour-proxy.mjs";
const root = resolve("out");
const base = process.env.BASE_PATH || "";
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon", ".txt": "text/plain" };
const port = Number(process.env.PORT || 3000);
const proxy = process.env.HDMS_LOCAL_SPLIT_DETOUR === "1" ? createLocalSplitDetourProxy({
  port,
  projectUrl: process.env.HDMS_SUPABASE_URL,
  publishableKey: process.env.HDMS_SUPABASE_PUBLISHABLE_KEY,
  serviceCode: process.env.HDMS_SPLIT_DETOUR_ACCESS_CODE,
}) : null;
createServer(async (req, res) => {
  try {
    const url = new URL(req.url, "http://localhost");
    const path = decodeURIComponent(url.pathname);
    if (proxy) {
      const allowedHost = `127.0.0.1:${port}`;
      res.setHeader("Content-Security-Policy", "frame-ancestors 'none'");
      res.setHeader("X-Frame-Options", "DENY");
      if (req.headers.host !== allowedHost || req.socket.remoteAddress !== "127.0.0.1") {
        res.writeHead(403).end("Local HDMS only");
        return;
      }
    }
    if (proxy && path === `${base}/api/local-split-detour/`) {
      await proxy(req, res);
      return;
    }
    if (base && path !== base && !path.startsWith(`${base}/`)) throw new Error("Not found");
    let file = resolve(root, `.${path.slice(base.length) || "/"}`);
    if (file !== root && !file.startsWith(root + sep)) throw new Error("Not found");
    if ((await stat(file)).isDirectory()) file = resolve(file, "index.html");
    res.setHeader("Content-Type", types[extname(file)] || "application/octet-stream");
    res.end(await readFile(file));
  } catch { res.writeHead(404); res.end("Not found"); }
}).listen(port, proxy ? "127.0.0.1" : "0.0.0.0");
