// Stage only an existing private Worker build + exact capability migration. Never publishes.
import { cpSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
const moduleDir=fileURLToPath(new URL(".",import.meta.url));
const [inputArg,outputArg,exactProjectId,...extra]=process.argv.slice(2);
if (!inputArg || !outputArg || !exactProjectId || extra.length) throw new Error("usage: node stage-native-owner-capability.mjs INPUT_SITE EMPTY_OUTPUT_DIR VERIFIED_SITE_ID");
const input=realpathSync(inputArg), output=resolve(outputArg);
const nested=relative(input,output);
if (!nested || (!nested.startsWith(".."+sep) && nested!==".." && !isAbsolute(nested)))
  throw new Error("Output must not be inside the source Site");
if (existsSync(output)) throw new Error("Output must be new");
const sourceManifest=JSON.parse(readFileSync(join(input,".openai/hosting.json"),"utf8"));
if (sourceManifest.project_id!==exactProjectId || sourceManifest.static!=null ||
    ![null,undefined,"DB"].includes(sourceManifest.d1))
  throw new Error("Use the exact verified private Worker Site with no conflicting DB binding");
const build=join(input,"dist");
for (const path of [join(input,"drizzle"),join(build,".openai/drizzle"),join(build,"_appgen_meta/drizzle")]) {
  if (existsSync(path) && (!lstatSync(path).isDirectory() || readdirSync(path).length>0))
    throw new Error("Existing Site migration history: append using its own journal; never replace it");
}
const builtManifestPath=join(build,".openai/hosting.json");
if (existsSync(builtManifestPath)) {
  const built=JSON.parse(readFileSync(builtManifestPath,"utf8"));
  if ((built.project_id!=null && built.project_id!==exactProjectId) || built.static!=null ||
      (built.d1!=null && built.d1!=="DB"))
    throw new Error("Existing Worker output belongs to a different host or binding");
}
const worker=join(build,"server/index.js");
if (!lstatSync(worker).isFile() || existsSync(join(build,"server/owner-native-capability.mjs")))
  throw new Error("Private Worker output missing or contains a competing capability module");

function checkTree(path) {
  for (const name of readdirSync(path)) {
    if (/^(?:\.env(?:\.|$)|\.dev\.vars(?:\.|$)|\.git$|node_modules$)|\.(?:pem|key|p12)$/i.test(name))
      throw new Error("Refusing to archive credential-shaped or source-only content");
    const child=join(path,name), entry=lstatSync(child);
    if (entry.isDirectory()) checkTree(child);
    else if (!entry.isFile()) throw new Error("Worker archive cannot include symlinks or special files");
  }
}
if (!lstatSync(build).isDirectory()) throw new Error("Worker dist must be a regular directory");
checkTree(build);
mkdirSync(output,{mode:0o700});
cpSync(build,join(output,"dist"),{recursive:true,errorOnExist:true,force:false,dereference:false});
const manifest={...sourceManifest,d1:"DB"};
for (const root of [output,join(output,"dist")]) {
  const directory=join(root,".openai");
  mkdirSync(directory,{recursive:true});
  writeFileSync(join(directory,"hosting.json"),JSON.stringify(manifest,null,2)+"\n");
}
cpSync(join(moduleDir,"drizzle"),join(output,"drizzle"),{recursive:true,errorOnExist:true,force:false});
cpSync(join(moduleDir,"owner-native-capability.mjs"),join(output,"dist/server/owner-native-capability.mjs"),
  {errorOnExist:true,force:false});
console.log("Staged the preserved Worker, DB binding and capability-only migration. No Site operation performed.");
