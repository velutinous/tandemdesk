#!/usr/bin/env node
// Builds docs/preview: the desk as a plain web page that runs without the
// server, for GitHub Pages. The page is the real one from web/; only the
// server is replaced, by scripts/preview-shim.js.
import { readFileSync, writeFileSync, mkdirSync, copyFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { PRESETS } from "../lib/providers/index.mjs";
import { MODELS } from "../lib/providers/demo.mjs";
import { themes } from "../lib/themes.mjs";
import { discover } from "../lib/skills.mjs";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

export function build(out = join(ROOT, "docs", "preview")) {
  mkdirSync(out, { recursive: true });
  for (const file of ["app.js", "app.css", "render.js", "art.js", "icon.svg"]) copyFileSync(join(ROOT, "web", file), join(out, file));
  copyFileSync(join(ROOT, "lib", "providers", "demo.mjs"), join(out, "demo.js"));
  copyFileSync(join(ROOT, "scripts", "preview-shim.js"), join(out, "shim.js"));
  const skills = discover({ dirs: [{ dir: join(ROOT, "skills"), source: "tandemdesk" }] }).map(({ body, ...rest }) => ({ ...rest, size: body.length }));
  writeFileSync(join(out, "data.js"), `export default ${JSON.stringify({ presets: PRESETS, demoModels: MODELS, themes: themes(null), skills }, null, 2)};\n`);
  const html = readFileSync(join(ROOT, "web", "index.html"), "utf8")
    .replace("__TOKEN__", "preview")
    .replace("<title>tandemdesk</title>", '<title>tandemdesk preview</title>\n<meta name="description" content="Try tandemdesk in your browser: AI models side by side, with live gauges. This preview uses a canned demo model.">\n<link rel="stylesheet" href="preview.css">')
    .replace('<script type="module" src="app.js"></script>', '<script type="module" src="shim.js"></script>\n<script type="module" src="app.js"></script>');
  writeFileSync(join(out, "index.html"), html);
  writeFileSync(join(out, "preview.css"), `.preview-banner { position: relative; z-index: 5; margin: 0; padding: 7px 14px; font-size: 13px; text-align: center; background: var(--panel); border-bottom: 1px solid var(--line); color: var(--muted); }\nbody { display: flex; flex-direction: column; }\n.desk { flex: 1; min-height: 0; height: auto; }\n@media (max-width: 820px) { .desk { height: auto; min-height: 0; } }\n`);
  return out;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) console.log(build());
