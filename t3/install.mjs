#!/usr/bin/env node
// Puts the tandemdesk themes into T3 Code's themes folder. It only ever
// writes or removes files whose names start with "tandemdesk-".
import { mkdirSync, writeFileSync, renameSync, rmSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { THEMES, GAUGES } from "./src/palettes.mjs";
import { theme, image, fileId } from "./build.mjs";

const HELP = `tandemdesk t3: install the tandemdesk look into T3 Code

  tandemdesk t3                       install all three themes with every gauge panel restyled
  tandemdesk t3 --theme silverline    one theme: ${Object.keys(THEMES).join(", ")} (or all)
  tandemdesk t3 --gauges load,limits  which panels to restyle: ${GAUGES.join(", ")} (or all, none)
  tandemdesk t3 --dest <folder>       T3 Code's themes folder, if it is not in the usual place
  tandemdesk t3 --dry-run             show what would be written, and write nothing
  tandemdesk t3 --remove              delete the tandemdesk themes again
`;

export function themesDir(env = process.env) {
  return env.T3CODE_HOME ? join(env.T3CODE_HOME, "userdata", "themes") : join(homedir(), ".t3", "userdata", "themes");
}

export function parse(argv) {
  const out = { themes: Object.keys(THEMES), gauges: [...GAUGES], dest: null, dry: false, remove: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const value = () => {
      const v = argv[++i];
      if (v == null || v.startsWith("--")) throw new Error(`${a} needs a value.`);
      return v;
    };
    if (a === "--help" || a === "-h") out.help = true;
    else if (a === "--dry-run") out.dry = true;
    else if (a === "--remove") out.remove = true;
    else if (a === "--dest") out.dest = value();
    else if (a === "--theme") {
      const v = value();
      out.themes = v === "all" ? Object.keys(THEMES) : v.split(",").map((s) => s.trim()).filter(Boolean);
      const bad = out.themes.filter((t) => !THEMES[t]);
      if (bad.length) throw new Error(`No theme called ${bad.join(", ")}. Pick from: ${Object.keys(THEMES).join(", ")}, or all.`);
    } else if (a === "--gauges") {
      const v = value();
      out.gauges = v === "all" ? [...GAUGES] : v === "none" ? [] : v.split(",").map((s) => s.trim()).filter(Boolean);
      const bad = out.gauges.filter((g) => !GAUGES.includes(g));
      if (bad.length) throw new Error(`No gauge called ${bad.join(", ")}. Pick from: ${GAUGES.join(", ")}, or all, or none.`);
    } else throw new Error(`Unknown option ${a}.`);
  }
  return out;
}

// T3 Code watches this folder, so each file is written whole under another
// name and then moved into place.
function put(path, content) {
  const tmp = `${path}.${randomBytes(4).toString("hex")}.tmp`;
  writeFileSync(tmp, content);
  renameSync(tmp, path);
}

export function install({ themes, gauges, dest, dry = false }) {
  const written = [];
  if (!dry) mkdirSync(dest, { recursive: true });
  for (const id of themes) {
    const json = join(dest, `${fileId(id)}.json`);
    if (!dry) put(json, JSON.stringify(theme(id, gauges), null, 2) + "\n");
    written.push(json);
    const png = image(id);
    if (png) {
      if (!dry) put(join(dest, `${fileId(id)}.png`), png);
      written.push(join(dest, `${fileId(id)}.png`));
    }
  }
  return written;
}

export function remove({ dest, dry = false }) {
  const gone = [];
  for (const id of Object.keys(THEMES)) {
    for (const ext of ["json", "png"]) {
      const path = join(dest, `${fileId(id)}.${ext}`);
      if (!existsSync(path)) continue;
      if (!dry) rmSync(path);
      gone.push(path);
    }
  }
  return gone;
}

export async function main(argv, { log = console.log, env = process.env } = {}) {
  let options;
  try {
    options = parse(argv);
  } catch (error) {
    log(`${error.message}\n\n${HELP}`);
    return 2;
  }
  if (options.help) {
    log(HELP);
    return 0;
  }
  const dest = options.dest || themesDir(env);
  if (options.remove) {
    const gone = remove({ dest, dry: options.dry });
    log(gone.length ? `${options.dry ? "Would remove" : "Removed"}:\n${gone.map((p) => `  ${p}`).join("\n")}` : `No tandemdesk themes found in ${dest}.`);
    if (gone.length && !options.dry) log("\nIf one of them was in use, pick another theme in T3 Code under Settings, then Appearance.");
    return 0;
  }
  const written = install({ ...options, dest });
  log(`${options.dry ? "Would write" : "Wrote"}:\n${written.map((p) => `  ${p}`).join("\n")}`);
  if (options.dry) return 0;
  const first = fileId(options.themes[0]);
  log(`
Next, in T3 Code:
  1. Open Settings, then Appearance, and pick "${THEMES[options.themes[0]].name}".
     From a terminal on the same machine, "t3 theme set ${first}" does the same.
  2. The gauge panels are hidden until you ask for them. Right-click the thread
     details card and tick Machine load, Context window and Usage limits.

To undo: tandemdesk t3 --remove`);
  return 0;
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, "/").split("/").pop())) {
  process.exitCode = await main(process.argv.slice(2));
}
