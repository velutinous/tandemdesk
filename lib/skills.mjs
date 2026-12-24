// Skills are folders with a SKILL.md: a short description up top and
// instructions below. Claude Code reads them natively; the desk makes the
// same files work with any model by adding the chosen ones to the system
// prompt.
import { readdirSync, readFileSync, statSync, existsSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";

const BUNDLED = fileURLToPath(new URL("../skills/", import.meta.url));
const MAX = 24000;

// Reads the block between the --- lines. Only simple "key: value" pairs.
export function parse(text) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text);
  const meta = {};
  if (m) {
    let key = null;
    for (const line of m[1].split(/\r?\n/)) {
      const kv = /^([A-Za-z][\w-]*):\s*(.*)$/.exec(line);
      if (kv) {
        key = kv[1];
        meta[key] = kv[2].replace(/^(["'])(.*)\1$/, "$2").replace(/^[>|][+-]?$/, "");
      } else if (key && /^\s+\S/.test(line)) meta[key] = `${meta[key]} ${line.trim()}`.trim();
    }
  }
  return { meta, body: (m ? text.slice(m[0].length) : text).trim() };
}

export function folders({ store, workdir, env = process.env } = {}) {
  const list = [{ dir: BUNDLED, source: "tandemdesk" }];
  if (store) list.push({ dir: store.path("skills"), source: "yours" });
  if (!env.TANDEMDESK_NO_CLAUDE_SKILLS) list.push({ dir: join(homedir(), ".claude", "skills"), source: "Claude Code" });
  if (workdir) list.push({ dir: join(workdir, ".claude", "skills"), source: "this project" });
  return list;
}

export function discover(options = {}) {
  const found = new Map();
  for (const { dir, source } of options.dirs || folders(options)) {
    if (!existsSync(dir)) continue;
    let names = [];
    try {
      names = readdirSync(dir);
    } catch {
      continue;
    }
    for (const name of names.sort()) {
      const file = join(dir, name, "SKILL.md");
      try {
        if (!statSync(file).isFile()) continue;
        const text = readFileSync(file, "utf8");
        const { meta, body } = parse(text);
        if (!body) continue;
        const id = `${source}/${name}`;
        found.set(id, { id, name: meta.name || name, description: (meta.description || "").slice(0, 300), source, body: body.slice(0, MAX), cut: body.length > MAX });
      } catch {}
    }
  }
  return [...found.values()];
}

// The system prompt for a run: the chosen skills, each under its own heading.
export function compose(skills, chosen) {
  const picked = skills.filter((s) => chosen?.includes(s.id));
  if (!picked.length) return "";
  return ["The person you are working with has switched on the following skills. Follow each one when it applies.", ...picked.map((s) => `## Skill: ${s.name}\n\n${s.body}`)].join("\n\n");
}
