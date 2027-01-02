// Writes the whole site into one HTML file, for a school without a web server: open it from a computer or a shared
// folder. Run `npm run build`. Every module keeps a scope of its own, and nothing else is changed.

import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path/posix";
import { pathToFileURL } from "node:url";

const OUT = "dist/student-grade-advisor.html";
const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const IMPORT = /^import (?:\{([^}]+)\}|\* as (\w+)) from "(\.[^"]+)";$/gm;
const EXPORT = /^export (?=(?:async function|function|const|class) (\w+))/gm;

// Every module after the ones it needs.
function modulesOf(entry) {
  const ordered = new Map();
  const visit = (path, needed) => {
    if (needed.includes(path)) throw new Error(`These modules need each other: ${[...needed, path].join(", ")}`);
    if (ordered.has(path)) return;
    const code = read(path);
    for (const [, , , from] of code.matchAll(IMPORT)) visit(join(dirname(path), from), [...needed, path]);
    ordered.set(path, code);
  };
  visit(entry, []);
  return ordered;
}

export function bundle(entry) {
  const parts = ["const modules = {};"];
  for (const [path, code] of modulesOf(entry)) {
    const exported = [...code.matchAll(EXPORT)].map(([, name]) => name);
    const own = code
      .replace(IMPORT, (_, names, all, from) => `const ${all ?? `{${names.replace(/ as /g, ": ")}}`} = modules["${join(dirname(path), from)}"];`)
      .replace(EXPORT, "");
    const left = own.match(/^(?:import|export)\b.*/m);
    if (left) throw new Error(`${path} has a line this build does not know: ${left[0]}`);
    parts.push(`modules["${path}"] = (() => {\n${own}\nreturn { ${exported.join(", ")} };\n})();`);
  }
  return parts.join("\n");
}

const hashOf = (text) => `'sha256-${createHash("sha256").update(text).digest("base64")}'`;

export function singleFile() {
  const script = `\n${bundle("js/app.js")}\n`;
  const style = `\n${read("style.css")}`;
  if (/<\/(script|style)/i.test(script + style)) throw new Error("The code would end its own tag.");
  const swap = (html, old, text) => {
    if (html.split(old).length !== 2) throw new Error(`index.html has no single ${old}`);
    return html.replace(old, () => text);
  };
  // As strict as the site's own rule: only this very script and style, and no contact with any server.
  let html = swap(read("index.html"), "script-src 'self'; style-src 'self'", `script-src ${hashOf(script)}; style-src ${hashOf(style)}`);
  html = swap(html, "scripts come only from this site", "only the script in this file runs");
  html = swap(html, '<link rel="stylesheet" href="style.css">', `<style>${style}</style>`);
  return swap(html, '<script type="module" src="js/app.js"></script>', `<script type="module">${script}</script>`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const out = new URL(OUT, import.meta.url);
  mkdirSync(new URL(".", out), { recursive: true });
  writeFileSync(out, singleFile());
  console.log(`web/${OUT}`);
}
