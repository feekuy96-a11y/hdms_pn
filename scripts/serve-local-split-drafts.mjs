import { createServer } from "node:http";
import { readFile, realpath, stat } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import { createLocalSplitDraftProxy, localSplitDraftApiPath } from "./local-split-detour-drafts-proxy.mjs";

if (process.env.HDMS_ENABLE_LOCAL_SPLIT_DRAFTS!=="1") throw new Error("Local split drafts not enabled");
const port=Number(process.env.PORT||3000);
const host=`127.0.0.1:${port}`;
const base=process.env.BASE_PATH||"";
const apiPath=localSplitDraftApiPath(base);
const root=await realpath(resolve("out"));
const types={".html":"text/html",".js":"text/javascript",".css":"text/css",".json":"application/json",
  ".svg":"image/svg+xml",".png":"image/png",".webp":"image/webp",".woff2":"font/woff2",".ico":"image/x-icon",
  ".jpg":"image/jpeg",".txt":"text/plain"};
const proxy=createLocalSplitDraftProxy({port,basePath:base,enableTurns:process.env.HDMS_ENABLE_PRIVATE_CONFIRMED_TURNS==="1",projectUrl:process.env.HDMS_LOCAL_SUPABASE_URL,
  publishableKey:process.env.HDMS_LOCAL_SUPABASE_PUBLISHABLE_KEY,machineCode:process.env.HDMS_SPLIT_DETOUR_DRAFTS_MACHINE_CODE});
const server=createServer(async (req,res)=>{
  if (req.headers.host!==host || req.socket.remoteAddress!=="127.0.0.1") {res.writeHead(403);res.end();return;}
  if (req.url===apiPath) {await proxy(req,res);return;}
  if (!["GET","HEAD"].includes(req.method||"")) {res.writeHead(405);res.end();return;}
  try {
    const url = new URL(req.url,`http://${host}`);
    const path=decodeURIComponent(url.pathname);
    if (base && path!==base && !path.startsWith(base+"/")) throw new Error("not_found");
    let file=resolve(root,"."+ (path.slice(base.length)||"/"));
    if (file!==root && !file.startsWith(root+sep)) throw new Error("not_found");
    if ((await stat(file)).isDirectory()) file=resolve(file,"index.html");
    file=await realpath(file);
    if (!file.startsWith(root+sep)) throw new Error("not_found");
    res.setHeader("Content-Type",types[extname(file)]||"application/octet-stream");
    res.setHeader("X-Content-Type-Options","nosniff");
    res.setHeader("Content-Security-Policy","frame-ancestors 'none'; base-uri 'self'; object-src 'none'; script-src 'self' 'unsafe-inline'");
    res.setHeader("Cross-Origin-Resource-Policy","same-origin");
    res.setHeader("Referrer-Policy","no-referrer");
    if (req.method==="HEAD") {res.end();return;}
    res.end(await readFile(file));
  } catch {res.writeHead(404);res.end();}
});
server.headersTimeout=10_000;
server.requestTimeout=15_000;
server.listen(port,"127.0.0.1");
