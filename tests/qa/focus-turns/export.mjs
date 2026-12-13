import { readFile, writeFile } from "node:fs/promises";
import ts from "typescript";

const root = new URL("../../../", import.meta.url);
const read = path => readFile(new URL(path, root), "utf8");
const output = process.argv[2];
if (!output?.endsWith(".html")) throw new Error("Provide an output .html path.");
const jsx = code => ts.transpileModule(code, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
}).outputText.replace(/^export (?=(?:function|const) )/gm, "");
const [template, leaflet, leafletCss, turnCss, mapTs, editorTs, editorJs, demoJs, leafletLicense] = await Promise.all([
  read("tests/qa/focus-turns/index.html"), read("node_modules/leaflet/dist/leaflet.js"),
  read("node_modules/leaflet/dist/leaflet.css"), read("components/map/confirmed-detour-turns.css"),
  read("components/map/confirmed-detour-turns.ts"), read("components/map/confirmed-detour-turn-editor.ts"),
  read("tests/qa/focus-turns/editor.js"), read("tests/qa/focus-turns/demo.js"),
  read("node_modules/leaflet/LICENSE"),
]);
const bareEditor = editorJs.replace(/^import .*;$/gm, "").replace(/^export /gm, "");
const bareDemo = demoJs.replace(/^import .*;$/gm, "")
  .replace('window.location.pathname.endsWith("/editor/")', 'window.location.hash !== "#focus"')
  .replace('  const { mountPrivateEditor } = await import("./editor.js");\n', "");
const style = leafletCss.replace(/url\(images\/[^)]+\)/g, "none") + "\n" + turnCss;
const source = leaflet.replace(/^\/\/# sourceMappingURL=.*$/gm, "");
const js = [jsx(mapTs), jsx(editorTs), bareEditor, bareDemo].join("\n");
if (/<\/script/i.test(source) || /<\/script/i.test(js)) throw new Error("Unsafe script terminator in generated fixture.");
const file = template
  .replace(/<link rel="stylesheet"[^>]*>/g, "")
  .replace(/<script[^>]*src=.*?><\/script>/g, "")
  .replace("<title>", '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; script-src \'unsafe-inline\'; img-src data:; connect-src \'none\'"><title>')
  .replace("</head>", `<style>${style}</style></head>`)
  .replace("<nav ", '<p><a href="#focus">โหมดโฟกัสและดูโดยตรง</a> · <a href="#editor">ร่างแอดมิน</a></p><nav ')
  .replace("</body>", `<script>${source}</script><script>${js}\naddEventListener("hashchange",()=>location.reload());</script></body>`);
await writeFile(output, `<!-- QA only; Leaflet licence follows.\n${leafletLicense} -->\n${file}`);
