#!/usr/bin/env node
// Retakes the pictures in docs/shots from the browser preview. Needs Playwright
// and ffmpeg, which are not dependencies of tandemdesk: this is a maintainer's
// tool. Usage: node scripts/shots.mjs
import { createServer } from "node:http";
import { readFileSync, writeFileSync, mkdirSync, rmSync, mkdtempSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { join, extname, normalize } from "node:path";
import { tmpdir } from "node:os";
import { build } from "./preview.mjs";

const { chromium } = createRequire(import.meta.url)("playwright");
const ROOT = fileURLToPath(new URL("../", import.meta.url));
const site = build();
const out = join(ROOT, "docs", "shots");
mkdirSync(out, { recursive: true });

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml" };
const server = createServer((req, res) => {
  const path = normalize(new URL(req.url, "http://x").pathname).replace(/^\/+/, "") || "index.html";
  try {
    res.writeHead(200, { "content-type": TYPES[extname(path)] || "application/octet-stream" }).end(readFileSync(join(site, path)));
  } catch {
    res.writeHead(404).end();
  }
}).listen(0, "127.0.0.1");
await new Promise((r) => server.once("listening", r));
const base = `http://127.0.0.1:${server.address().port}/`;

const PROMPT = "Explain what a race condition is.";
const browser = await chromium.launch();

// The film: frames are taken as fast as the browser gives them while the page
// is driven like a person would, then ffmpeg joins them at their real timing.
async function film() {
  const frames = mkdtempSync(join(tmpdir(), "tandemdesk-frames-"));
  const page = await open({ width: 1280, height: 720, scale: 1.5 });
  await page.evaluate(() => {
    const dot = document.createElement("div");
    dot.id = "film-cursor";
    Object.assign(dot.style, { position: "fixed", zIndex: "99", width: "16px", height: "16px", marginLeft: "-8px", marginTop: "-8px", borderRadius: "50%", background: "rgba(255,255,255,.85)", boxShadow: "0 0 0 2px rgba(0,0,0,.55)", pointerEvents: "none", left: "640px", top: "400px" });
    document.body.append(dot);
    document.addEventListener("mousemove", (e) => {
      const host = document.querySelector("dialog[open]") || document.body;
      if (dot.parentNode !== host) host.append(dot);
      const box = host === document.body ? { left: 0, top: 0 } : host.getBoundingClientRect();
      dot.style.left = `${e.clientX - box.left}px`;
      dot.style.top = `${e.clientY - box.top}px`;
    }, true);
  });
  const shots = [];
  let rolling = true;
  const camera = (async () => {
    while (rolling) {
      const file = join(frames, `f${String(shots.length).padStart(4, "0")}.png`);
      const at = Date.now();
      await page.screenshot({ path: file });
      shots.push({ file, at });
    }
  })();
  const wait = (ms) => page.waitForTimeout(ms);
  const go = async (target) => {
    const box = await (typeof target === "string" ? page.locator(target).first() : target).boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 14 });
    await wait(250);
  };
  const click = async (target) => {
    await go(target);
    await (typeof target === "string" ? page.locator(target).first() : target).click();
  };
  // Types into one column's own box and sends it; only that column answers.
  const say = async (text, column, { waitForIt = true } = {}) => {
    const box = page.locator(".pane-ask textarea").nth(column);
    await click(box);
    await page.keyboard.type(text, { delay: 26 });
    await wait(350);
    const section = page.locator("#panes .pane").nth(column);
    const before = await section.locator(".reply-tools").count();
    await page.keyboard.press("Enter");
    if (!waitForIt) return;
    await page.waitForFunction(([c, n]) => document.querySelectorAll("#panes .pane")[c].querySelectorAll(".reply-tools").length > n, [column, before], { timeout: 30000 });
    await wait(1500);
  };

  await wait(900);
  // Choose a different model for the first column.
  await click(".model-button");
  await wait(900);
  await click(page.getByRole("menuitemradio", { name: "demo-coder" }).first());
  await wait(900);
  // Each column gets its own prompt. The second is sent while the first is still writing.
  await say("Write a withdraw function that is safe to call twice.", 0, { waitForIt: false });
  await say("Explain what a race condition is.", 1);
  // A third column with its own model and its own question.
  await click("#add-pane");
  await wait(700);
  await click(page.locator(".model-button").nth(2));
  await wait(800);
  await click(page.locator(".model-menu:not([hidden])").getByRole("menuitemradio", { name: "demo-quick" }));
  await wait(700);
  await say("Give me three names for this tool.", 2);
  await say("Now make it shorter.", 0);
  // Where a real model API is added.
  await click("#open-models");
  await wait(900);
  await go('select[aria-label="Kind of model API to add"]');
  await page.selectOption('select[aria-label="Kind of model API to add"]', { label: "OpenRouter" });
  await wait(2600);
  await click("#models-dialog [data-close]");
  await wait(500);
  // Themes.
  await click("#open-settings");
  await wait(600);
  for (const name of ["Slate", "Daybreak", "Silverline"]) {
    await click(page.locator("#settings-dialog .theme", { hasText: name }));
    await wait(700);
    await click("#settings-dialog [data-close]");
    await wait(1700);
    if (name !== "Silverline") await click("#open-settings");
    await wait(400);
  }
  await wait(800);

  rolling = false;
  await camera;
  await page.close();
  const list = shots.map((s, i) => `file '${s.file}'\nduration ${(((shots[i + 1]?.at ?? s.at + 100) - s.at) / 1000).toFixed(3)}`).join("\n");
  writeFileSync(join(frames, "list.txt"), `${list}\nfile '${shots.at(-1).file}'\n`);
  const from = ["-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", join(frames, "list.txt")];
  execFileSync("ffmpeg", [...from, "-vf", "fps=24,format=yuv420p", "-c:v", "libx264", "-crf", "23", "-preset", "slow", "-movflags", "+faststart", join(out, "tandemdesk.mp4")]);
  execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-t", "21", "-i", join(out, "tandemdesk.mp4"), "-vf", "fps=8,scale=880:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=48[p];[b][p]paletteuse=dither=none", join(out, "desk.gif")]);
  rmSync(frames, { recursive: true, force: true });
}

async function open({ theme = "silverline", width = 1440, height = 860, scale = 2 } = {}) {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: scale });
  page.on("pageerror", (e) => { throw e; });
  await page.goto(`${base}?theme=${theme}`);
  await page.waitForSelector(".pane");
  return page;
}
// A different prompt in each column, the way the desk is meant to be used.
async function ask(page) {
  const prompts = [PROMPT, "Give me three names for a tool that compares AI models."];
  for (const [i, text] of prompts.entries()) {
    await page.locator(".pane-ask textarea").nth(i).fill(text);
    await page.locator(".pane-ask textarea").nth(i).press("Enter");
  }
  await page.waitForFunction(() => document.querySelectorAll(".reply-tools").length >= 2, null, { timeout: 20000 });
  await page.waitForTimeout(1700);
}

for (const theme of ["silverline", "slate", "daybreak"]) {
  const page = await open({ theme });
  await ask(page);
  await page.screenshot({ path: join(out, `desk-${theme}.png`) });
  await page.close();
}
{
  const page = await open({ width: 390, height: 844 });
  await ask(page);
  await page.screenshot({ path: join(out, "phone.png") });
  await page.close();
}
for (const [name, button] of [["models", "#open-models"], ["settings", "#open-settings"]]) {
  const page = await open();
  await page.click(button);
  await page.waitForTimeout(400);
  await page.screenshot({ path: join(out, `${name}.png`) });
  await page.close();
}
await film();
for (const name of ["desk-silverline", "desk-slate", "desk-daybreak", "phone", "models", "settings"]) {
  execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-i", join(out, `${name}.png`), "-quality", "88", join(out, `${name}.webp`)]);
  rmSync(join(out, `${name}.png`));
}
await browser.close();
server.close();
console.log(out);
