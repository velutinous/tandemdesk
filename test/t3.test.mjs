import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, writeFileSync, existsSync, mkdtempSync } from "node:fs";
import { inflateSync } from "node:zlib";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { THEMES, GAUGES, ROLES } from "../t3/src/palettes.mjs";
import { theme, image, minify, fileId } from "../t3/build.mjs";
import { parse, install, remove, main, themesDir } from "../t3/install.mjs";
import { encode } from "../t3/png.mjs";

const OUT = fileURLToPath(new URL("../t3/themes/", import.meta.url));
const temp = () => mkdtempSync(join(tmpdir(), "tandemdesk-t3-"));

// The class names T3 Code lists as safe for themes. Any other class in a
// selector is one of its internal names and can change in an update.
const SAFE_CLASSES = new Set(["dark", "messages-timeline-scroll", "chat-markdown", "chat-markdown-codeblock", "composer-tiptap"]);
const SAFE_ATTRIBUTES = /^(data-slot|data-thread-item|data-chat-header|data-workspace-area|data-timeline-row-kind|data-message-role|data-user-message-bubble|data-chat-composer-form|data-thread-details-card|data-thread-details-block-id|data-thread-terminal-drawer|data-settings-page-scroll|aria-label|aria-hidden|tabindex)$/;

function selectors(css) {
  const out = [];
  const plain = css.replace(/\/\*[\s\S]*?\*\//g, "");
  for (const m of plain.matchAll(/([^{}]+)\{[^{}]*\}/g)) {
    const sel = m[1].trim();
    if (!sel.startsWith("@")) out.push(sel);
  }
  return out;
}

test("every theme is a file T3 Code will accept", () => {
  for (const id of Object.keys(THEMES)) {
    const t = theme(id);
    assert.equal(t.version, 1);
    assert.ok(t.name.trim().length > 0 && t.name.length <= 48, id);
    assert.ok(["light", "dark"].includes(t.appearance));
    assert.match(fileId(id), /^[a-z0-9][a-z0-9-]{0,47}$/);
    for (const [role, value] of Object.entries(t.colors)) {
      assert.ok(ROLES.includes(role), `${id} uses a colour role T3 Code does not have: ${role}`);
      assert.match(value, /^#[0-9a-f]{6}([0-9a-f]{2})?$/, `${id}.${role}`);
    }
    for (const key of ["canvas", "accent"]) assert.match(t[key], /^#[0-9a-f]{6}$/);
    assert.ok(t.css.length < 100000, "T3 Code's limit for theme CSS");
  }
});

test("the CSS never loads a file from anywhere", () => {
  for (const id of Object.keys(THEMES)) {
    const css = theme(id).css;
    assert.doesNotMatch(css, /@import|image-set\(|\bsrc\(/i);
    assert.doesNotMatch(css, /url\(/i);
    assert.doesNotMatch(css, /\\/);
    assert.doesNotMatch(css, /expression\(|javascript:/i);
  }
});

test("the CSS only reaches for names T3 Code promises to keep", () => {
  const css = theme("silverline").css;
  const all = selectors(css);
  assert.ok(all.length >= 12);
  for (const sel of all) {
    for (const m of sel.matchAll(/\.(-?[_a-zA-Z][\w-]*)/g)) assert.ok(SAFE_CLASSES.has(m[1]), `class .${m[1]} in: ${sel}`);
    for (const m of sel.matchAll(/\[([a-z-]+)/g)) assert.match(m[1], SAFE_ATTRIBUTES, `attribute in: ${sel}`);
    assert.doesNotMatch(sel, /#[a-zA-Z]/, `id in: ${sel}`);
  }
});

test("the gauges you leave out are left out of the file", () => {
  const none = theme("slate", []).css;
  const onlyContext = theme("slate", ["context"]).css;
  assert.doesNotMatch(none, /data-thread-details-block-id/);
  assert.match(onlyContext, /block-id="context"/);
  assert.doesNotMatch(onlyContext, /machineLoad|block-id="usage"/);
  assert.match(theme("slate").css, /machineLoad/);
  assert.throws(() => theme("slate", ["rings"]), /No gauge called rings/);
  assert.throws(() => theme("nope"), /No theme called nope/);
});

test("only the theme with a picture gets one, and it is a real PNG of the right size", () => {
  assert.equal(image("slate"), null);
  assert.equal(image("daybreak"), null);
  assert.doesNotMatch(theme("slate").css, /theme-background-image/);
  assert.match(theme("silverline").css, /var\(--theme-background-image\)/);
  const png = image("silverline");
  assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  assert.equal(png.readUInt32BE(16), 1920);
  assert.equal(png.readUInt32BE(20), 1080);
  assert.ok(png.length < 16 * 1024 * 1024, "T3 Code's limit for a background");
  assert.ok(image("silverline").equals(png), "the same picture every time");
});

test("the PNG writer produces pixels that read back the same", () => {
  const rgb = Buffer.from([255, 0, 0, 0, 255, 0, 0, 0, 255, 9, 9, 9]);
  const png = encode(2, 2, rgb);
  const idat = png.subarray(png.indexOf("IDAT") + 4, png.indexOf("IEND") - 8);
  assert.deepEqual([...inflateSync(idat)], [0, 255, 0, 0, 0, 255, 0, 0, 0, 0, 255, 9, 9, 9]);
});

test("the files in the repository are what the build makes", () => {
  for (const id of Object.keys(THEMES)) {
    assert.deepEqual(JSON.parse(readFileSync(join(OUT, `${fileId(id)}.json`), "utf8")), theme(id), `${id}: run npm run build:t3`);
  }
  assert.ok(readFileSync(join(OUT, "tandemdesk-silverline.png")).equals(image("silverline")));
});

test("minifying keeps the rules and drops the comments", () => {
  assert.equal(minify("/* note */\na ,\n b > c {\n  color: red;\n  top: 0;\n}\n"), "a,b>c{color: red;top: 0}");
});

test("the installer's options are read and checked", () => {
  assert.deepEqual(parse([]).themes, ["silverline", "slate", "daybreak"]);
  assert.deepEqual(parse(["--theme", "slate", "--gauges", "load,limits"]).gauges, ["load", "limits"]);
  assert.deepEqual(parse(["--gauges", "none"]).gauges, []);
  assert.deepEqual(parse(["--theme", "all", "--gauges", "all"]).gauges, GAUGES);
  assert.throws(() => parse(["--theme", "neon"]), /No theme called neon/);
  assert.throws(() => parse(["--gauges", "rings"]), /No gauge called rings/);
  assert.throws(() => parse(["--dest"]), /needs a value/);
  assert.throws(() => parse(["--wat"]), /Unknown option/);
  assert.match(themesDir({ T3CODE_HOME: "/x/t3" }), /[\\/]x[\\/]t3[\\/]userdata[\\/]themes$/);
  assert.match(themesDir({}), /\.t3[\\/]userdata[\\/]themes$/);
});

test("installing writes only tandemdesk files, and removing takes only those away", () => {
  const dest = temp();
  writeFileSync(join(dest, "someone-elses.json"), "{}");
  writeFileSync(join(dest, "tandemdesk-notes.txt"), "mine");
  const written = install({ themes: ["silverline", "slate"], gauges: ["context"], dest });
  assert.deepEqual(readdirSync(dest).sort(), ["someone-elses.json", "tandemdesk-notes.txt", "tandemdesk-silverline.json", "tandemdesk-silverline.png", "tandemdesk-slate.json"]);
  assert.equal(written.length, 3);
  assert.deepEqual(JSON.parse(readFileSync(join(dest, "tandemdesk-slate.json"), "utf8")), theme("slate", ["context"]));
  install({ themes: ["silverline"], gauges: [], dest });
  assert.doesNotMatch(readFileSync(join(dest, "tandemdesk-silverline.json"), "utf8"), /block-id/);
  assert.equal(remove({ dest }).length, 3);
  assert.deepEqual(readdirSync(dest).sort(), ["someone-elses.json", "tandemdesk-notes.txt"]);
  assert.deepEqual(remove({ dest }), []);
});

test("a dry run writes nothing, and the command explains the next step", async () => {
  const dest = join(temp(), "not-made-yet");
  const lines = [];
  const log = (text) => lines.push(text);
  assert.equal(await main(["--dry-run", "--dest", dest], { log }), 0);
  assert.equal(existsSync(dest), false);
  assert.match(lines.join("\n"), /Would write/);
  lines.length = 0;
  assert.equal(await main(["--theme", "daybreak", "--dest", dest], { log }), 0);
  assert.deepEqual(readdirSync(dest), ["tandemdesk-daybreak.json"]);
  assert.match(lines.join("\n"), /t3 theme set tandemdesk-daybreak/);
  assert.match(lines.join("\n"), /Machine load, Context window and Usage limits/);
  lines.length = 0;
  assert.equal(await main(["--theme", "neon"], { log }), 2);
  assert.match(lines.join("\n"), /No theme called neon/);
  assert.equal(await main(["--remove", "--dest", dest], { log }), 0);
  assert.deepEqual(readdirSync(dest), []);
  assert.equal(await main([], { log, env: { T3CODE_HOME: join(dest, "home") } }), 0);
  assert.equal(readdirSync(join(dest, "home", "userdata", "themes")).length, 4);
});
