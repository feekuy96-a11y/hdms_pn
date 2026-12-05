import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { readFileSync, existsSync, renameSync, writeFileSync } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";

const port = Number(process.env.PORT || 43125);
const origin = "http://127.0.0.1:" + port;
const base = "/hdms_pn";
const entry = base + "/admin/test-closures/";
const state = resolve("closure-test-only.json");
const root = resolve("out");
let rows = existsSync(state) ? JSON.parse(readFileSync(state, "utf8")) : [];
const contentTypes = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".woff2": "font/woff2", ".png": "image/png" };
const text = (v, max) => typeof v === "string" && v.length <= max;
const point = value => Array.isArray(value) && value.length === 2 && value.every(n => Number.isInteger(n) && n >= 0 && n <= 100);
const stop = p => p && point(p.position) && text(p.km,12) && text(p.area,180) && text(p.landmark,180) &&
  { position:p.position,km:p.km,area:p.area,landmark:p.landmark,photo:"" };
const clean = d => {
  if (!d || !text(d.label,80) || !d.label.trim() || !text(d.reason,500) || !text(d.note,500) || !text(d.begins,16) || !text(d.ends,16)) return null;
  const a=stop(d.a), b=stop(d.b);
  if (!a || !b || a.position.join() === b.position.join()) return null;
  return { label:d.label.trim(),a,b,reason:d.reason,note:d.note,begins:d.begins,ends:d.ends };
};
createServer(async (req,res)=>{
  function end(code, body) {
    res.writeHead(code, { "Content-Type": "application/json", "Cache-Control": "no-store" });
    res.end(body === undefined ? undefined : JSON.stringify(body));
  }
  if (req.headers.host !== "127.0.0.1:" + port) return end(403);
  const path = new URL(req.url,origin).pathname;
  if (path === entry + "api/") {
    if (req.method === "GET") return end(200,rows);
    if (req.method !== "POST" || req.headers.origin !== origin) return end(403);
    if (req.headers["content-type"] !== "application/json") return end(415);
    const chunks=[];
    let size=0;
    try {
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 8192) return end(413);
        chunks.push(chunk);
      }
      const { action,id,revision,draft } = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      if (typeof id !== "string" || id.length > 36 || !Number.isSafeInteger(revision) || revision < 0) return end(400);
      const i=rows.findIndex(r=>r.id===id), next=rows.slice();
      if (id && (i < 0 || rows[i].revision !== revision)) return end(409);
      if (action === "delete" || action === "restore") {
        if (i < 0 || rows[i].hidden === (action === "delete")) return end(409);
        next[i] = {...rows[i], revision:revision+1, hidden:action === "delete"};
      } else if (action === "save") {
        const valid=clean(draft);
        if (!valid || (i >= 0 && rows[i].hidden) || (i < 0 && revision !== 0)) return end(400);
        if (i < 0) {
          if (next.length >= 100) return end(429);
          next.push({...valid,id:randomUUID(),revision:1,hidden:false});
        } else next[i]={...valid,id,revision:revision+1,hidden:false};
      } else return end(400);
      writeFileSync(state + ".tmp",JSON.stringify(next),{mode:0o600});
      renameSync(state + ".tmp",state);
      rows=next;
      return end(200,rows);
    } catch { return end(400); }
  }
  if (req.method !== "GET" || (path !== entry && !path.startsWith(base + "/_next/"))) return end(404);
  try {
    let file=resolve(root,"."+decodeURIComponent(path.slice(base.length)));
    if (!file.startsWith(root + sep) || (path !== entry && !file.startsWith(resolve(root,"_next") + sep))) return end(404);
    if ((await stat(file)).isDirectory()) file=resolve(file,"index.html");
    res.setHeader("Content-Type",contentTypes[extname(file)] || "application/octet-stream");
    res.end(await readFile(file));
  } catch { end(404); }
}).listen(port,"127.0.0.1",()=>console.log(origin + entry));
