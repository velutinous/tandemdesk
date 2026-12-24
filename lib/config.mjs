// Where tandemdesk keeps its files, and how they are read and written.
import { mkdirSync, readFileSync, writeFileSync, renameSync, existsSync, chmodSync, readdirSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";

export function home(env = process.env) {
  return env.TANDEMDESK_HOME || join(homedir(), ".tandemdesk");
}

export class Store {
  constructor(dir = home()) {
    this.dir = dir;
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    for (const sub of ["threads", "usage", "themes", "skills"]) mkdirSync(join(dir, sub), { recursive: true });
  }
  path(...parts) {
    return join(this.dir, ...parts);
  }
  read(name, fallback) {
    try {
      return JSON.parse(readFileSync(this.path(name), "utf8"));
    } catch {
      return fallback;
    }
  }
  // Written to a temporary file first, so a crash never leaves half a file.
  write(name, value, mode = 0o600) {
    const target = this.path(name);
    const tmp = `${target}.${randomBytes(4).toString("hex")}.tmp`;
    writeFileSync(tmp, JSON.stringify(value, null, 2) + "\n", { mode });
    renameSync(tmp, target);
    try {
      chmodSync(target, mode);
    } catch {}
  }
  list(sub, ext = ".json") {
    const dir = this.path(sub);
    return existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith(ext)) : [];
  }
  remove(name) {
    rmSync(this.path(name), { force: true });
  }
}

export const DEFAULT_SETTINGS = { theme: "silverline", budgetDaily: null, workdir: null, panes: null };

export function settings(store) {
  return { ...DEFAULT_SETTINGS, ...store.read("settings.json", {}) };
}

export function id(prefix = "") {
  return prefix + randomBytes(6).toString("hex");
}
