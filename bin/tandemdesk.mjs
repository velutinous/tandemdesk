#!/usr/bin/env node
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Store, home } from "../lib/config.mjs";
import { createServer } from "../lib/server.mjs";

const HELP = `tandemdesk: run AI models and coding agents side by side

  tandemdesk               start the desk and open it in your browser
  tandemdesk demo          the same, with a throwaway profile and the demo model only
  tandemdesk models        list the model APIs you have added
  tandemdesk t3 [options]  install the theme and gauge pack into T3 Code (see t3/README.md)

  --port <n>      use a fixed port (default: any free one)
  --no-open       do not open the browser
  --home <dir>    keep settings somewhere other than ${home()}
  --version, --help

Settings, threads and saved keys live in ${home()}.
`;

function parse(argv) {
  const out = { command: null, rest: [], open: true, port: 0, home: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--help" || a === "-h") out.help = true;
    else if (a === "--version" || a === "-v") out.version = true;
    else if (a === "--no-open") out.open = false;
    else if (a === "--port") out.port = Number(argv[++i]);
    else if (a === "--home") out.home = argv[++i];
    else if (!out.command) out.command = a;
    else out.rest.push(a);
  }
  return out;
}

function open(url) {
  const [cmd, args] = process.platform === "darwin" ? ["open", [url]] : process.platform === "win32" ? ["cmd", ["/c", "start", "", url]] : ["xdg-open", [url]];
  try {
    spawn(cmd, args, { stdio: "ignore", detached: true }).on("error", () => {}).unref();
  } catch {}
}

const args = parse(process.argv.slice(2));
if (args.version) {
  console.log(JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version);
} else if (args.help || (args.command && !["demo", "models", "t3"].includes(args.command))) {
  console.log(HELP);
  process.exitCode = args.help ? 0 : 2;
} else if (args.command === "t3") {
  const { main } = await import("../t3/install.mjs");
  process.exitCode = await main(process.argv.slice(process.argv.indexOf("t3") + 1));
} else if (args.command === "models") {
  const { Desk } = await import("../lib/desk.mjs");
  const desk = new Desk({ store: new Store(args.home || home()) });
  for (const p of desk.state().providers) {
    const key = p.key ? (p.key.has ? `key from ${p.key.from}` : "no key") : p.kind === "agent" ? "installed agent" : "built in";
    console.log(`${p.name}  (${p.kind}, ${key}, ${p.models?.length || 0} models)`);
  }
} else {
  if (!Number.isInteger(args.port) || args.port < 0 || args.port > 65535) {
    console.error("--port needs a number between 0 and 65535.");
    process.exit(2);
  }
  const demo = args.command === "demo";
  const dir = demo ? mkdtempSync(join(tmpdir(), "tandemdesk-demo-")) : args.home || home();
  const app = createServer({ store: new Store(dir), env: demo ? { TANDEMDESK_NO_CLAUDE_SKILLS: "1" } : process.env });
  const { url } = await app.listen(args.port);
  console.log(`tandemdesk is running at ${url}`);
  console.log(demo ? "Demo profile: nothing here is saved, and only the demo model is set up." : `Settings are in ${dir}`);
  console.log("Press Ctrl+C to stop.");
  if (args.open) open(url);
  const quit = () => app.close().then(() => process.exit(0));
  process.on("SIGINT", quit);
  process.on("SIGTERM", quit);
}
