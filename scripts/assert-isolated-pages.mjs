import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

const out = resolve(process.argv[2] || "out");
const fixtureHost = "127.0.0.1:39179";
const publicConfig = JSON.parse(readFileSync(new URL("../.github/hdms-public.json", import.meta.url), "utf8"));
const productionHost = new URL(publicConfig.supabaseUrl).hostname;
if (productionHost === fixtureHost.split(":")[0]) throw new Error("Invalid fixture/production host overlap");

let foundFixture = false;
for (const path of readdirSync(out, { recursive: true })) {
  if (typeof path !== "string" || !/\.(?:js|html|json|txt)$/.test(path)) continue;
  const output = readFileSync(resolve(out, path), "utf8");
  if (output.includes(productionHost)) throw new Error("Production HDMS host in isolated Pages artifact");
  if (output.includes(fixtureHost)) foundFixture = true;
}
if (!foundFixture) throw new Error("Isolated Pages artifact is missing its loopback fixture host");
console.log("Pages artifact contains the loopback fixture host and excludes the production HDMS host.");
