#!/usr/bin/env node
// Builds the T3 Code theme files from the sources in t3/src.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { THEMES, GAUGES } from "./src/palettes.mjs";
import { art } from "./png.mjs";

const SRC = fileURLToPath(new URL("./src/", import.meta.url));
const OUT = fileURLToPath(new URL("./themes/", import.meta.url));

export function minify(css) {
  return css
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\s+/g, " ")
    .replace(/\s*([{};,>])\s*/g, "$1")
    .replace(/;}/g, "}")
    .trim();
}

export const fileId = (theme) => `tandemdesk-${theme}`;

// One theme as T3 Code reads it. `gauges` picks which panels get restyled.
export function theme(id, gauges = GAUGES) {
  const t = THEMES[id];
  if (!t) throw new Error(`No theme called ${id}. Pick one of: ${Object.keys(THEMES).join(", ")}.`);
  const unknown = gauges.filter((g) => !GAUGES.includes(g));
  if (unknown.length) throw new Error(`No gauge called ${unknown.join(", ")}. Pick from: ${GAUGES.join(", ")}.`);
  const parts = ["glass.css", ...(t.art ? ["art.css"] : []), ...GAUGES.filter((g) => gauges.includes(g)).map((g) => join("gauges", `${g}.css`))];
  return { version: 1, name: t.name, appearance: t.appearance, canvas: t.canvas, accent: t.accent, colors: t.colors, css: parts.map((p) => minify(readFileSync(join(SRC, p), "utf8"))).join("\n") };
}

export function image(id) {
  return THEMES[id]?.art ? art({ canvas: THEMES[id].canvas }) : null;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  mkdirSync(OUT, { recursive: true });
  for (const id of Object.keys(THEMES)) {
    writeFileSync(join(OUT, `${fileId(id)}.json`), JSON.stringify(theme(id), null, 2) + "\n");
    const png = image(id);
    if (png) writeFileSync(join(OUT, `${fileId(id)}.png`), png);
    console.log(`t3/themes/${fileId(id)}.json${png ? " and .png" : ""}`);
  }
}
