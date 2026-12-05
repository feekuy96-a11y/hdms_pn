import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const route = "/owner-editor/";
const destination = process.argv[2];
if (!destination || existsSync(destination)) throw new Error("Provide a new artifact directory");
const index = "out/owner-editor/index.html";
const html = readFileSync(index, "utf8");
const inline = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
if (!inline.length) throw new Error("Expected Next bootstrap scripts");
const hashes = [];
for (const [, attrs, body] of inline) {
  const src = attrs.match(/\bsrc="([^"]+)"/)?.[1];
  if (src) {
    if (!src.startsWith("/_next/static/") || !existsSync(join("out", src))) throw new Error("Artifact has a missing/external script");
  } else {
    hashes.push("'sha256-" + createHash("sha256").update(body).digest("base64") + "'");
  }
}
const csp = [
  "default-src 'none'", "base-uri 'none'", "frame-ancestors 'none'", "object-src 'none'",
  "form-action 'self'", "connect-src 'self'", "img-src 'self' data: blob:", "font-src 'self'",
  "style-src 'self' 'unsafe-inline'", "script-src 'self' " + [...new Set(hashes)].join(" "),
].join("; ");
mkdirSync(join(destination, "static/owner-editor"), { recursive: true });
mkdirSync(join(destination, "static/_next"), { recursive: true });
cpSync(index, join(destination, "static/owner-editor/index.html"));
cpSync("out/_next/static", join(destination, "static/_next/static"), { recursive: true });
writeFileSync(join(destination, "host-contract.json"), JSON.stringify({
  route, file: "static/owner-editor/index.html", assetPathPrefix: "/_next/static/",
  htmlHeaders: { "Content-Security-Policy": csp, "Cache-Control": "no-store",
    "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff", "X-Robots-Tag": "noindex, nofollow" },
  assetHeaders: { "X-Content-Type-Options": "nosniff" },
  access: "Existing native private owner audience; authorize HTML, assets and APIs. No anonymous/static fallback.",
  brokerPaths: ["GET /api/owner/split-session", "POST /api/owner/split-drafts", "GET /api/owner/split-media/<opaque ref>"],
  mount: "Same HTTPS origin. Serve exact HTML, own assets only, and preserve existing routing and sign-out. Do not iframe.",
  notes: "No UI routing or map-picking adapter is enabled. Use the existing per-side coordinate/line fields. No release from this workflow."
}, null, 2) + "\n");
