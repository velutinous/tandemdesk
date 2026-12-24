import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { sse, ndjson } from "../lib/sse.mjs";
import { span, fromHeaders, level, dayPace } from "../lib/limits.mjs";
import { cpuBetween, memory, Gauges } from "../lib/gauges.mjs";
import { cost, Ledger, day } from "../lib/usage.mjs";
import { parse, discover, compose } from "../lib/skills.mjs";
import { read as readTheme, themes } from "../lib/themes.mjs";
import { blocks } from "../web/render.js";
import { ridges } from "../web/art.js";
import { tempStore, collect } from "./helpers.mjs";

const enc = new TextEncoder();
async function* chunks(...parts) {
  for (const p of parts) yield enc.encode(p);
}

test("server-sent events survive being cut anywhere", async () => {
  const got = await collect(sse(chunks("data: {\"a\"", ":1}\n\nevent: ping\nda", "ta: x\n\n: comment\n\ndata: one\ndata: two\r\n\r\ndata: last")));
  assert.deepEqual(got, [{ event: "message", data: '{"a":1}' }, { event: "ping", data: "x" }, { event: "message", data: "one\ntwo" }, { event: "message", data: "last" }]);
});

test("a multi-byte character split across two chunks is kept whole", async () => {
  const bytes = enc.encode("data: héllo ✓\n\n");
  async function* cut() {
    yield bytes.slice(0, 8);
    yield bytes.slice(8);
  }
  assert.equal((await collect(sse(cut())))[0].data, "héllo ✓");
});

test("one JSON value per line", async () => {
  assert.deepEqual(await collect(ndjson(chunks('{"a":1}\n{"b"', ":2}\n\n", '{"c":3}'))), ['{"a":1}', '{"b":2}', '{"c":3}']);
});

test("reset times are read in every form services use", () => {
  assert.equal(span("6m0s"), 360000);
  assert.equal(span("250ms"), 250);
  assert.equal(span("1h2m3.5s"), 3723500);
  assert.equal(span("30"), 30000);
  assert.equal(span("soon"), null);
});

test("Anthropic and OpenAI-style limit headers become bars", () => {
  const a = fromHeaders(new Headers({ "anthropic-ratelimit-requests-limit": "50", "anthropic-ratelimit-requests-remaining": "10", "anthropic-ratelimit-requests-reset": "2026-01-01T00:01:00Z", "anthropic-ratelimit-tokens-limit": "1000", "anthropic-ratelimit-tokens-remaining": "1000" }), Date.parse("2026-01-01T00:00:00Z"));
  assert.equal(a.length, 2);
  assert.equal(a[0].label, "Requests");
  assert.equal(a[0].used, 0.8);
  assert.equal(a[0].resetAt, Date.parse("2026-01-01T00:01:00Z"));
  assert.equal(a[1].used, 0);
  const o = fromHeaders({ "x-ratelimit-limit-tokens": "200", "x-ratelimit-remaining-tokens": "0", "x-ratelimit-reset-tokens": "1m30s" }, 1000);
  assert.deepEqual(o, [{ label: "Tokens", limit: 200, remaining: 0, used: 1, resetAt: 91000 }]);
  assert.deepEqual(fromHeaders({}), []);
  assert.deepEqual(fromHeaders({ "x-ratelimit-limit-requests": "abc", "x-ratelimit-remaining-requests": "1" }), []);
});

test("levels and the pace marker", () => {
  assert.deepEqual([level(0.2), level(0.8), level(1)], ["fine", "close", "over"]);
  const noon = new Date(2026, 0, 1, 12, 0, 0);
  assert.equal(dayPace(noon), 0.5);
});

test("processor share is worked out between two readings", () => {
  assert.equal(cpuBetween({ idle: 100, total: 200 }, { idle: 150, total: 400 }), 0.75);
  assert.equal(cpuBetween({ idle: 1, total: 1 }, { idle: 1, total: 1 }), 0);
});

test("memory uses MemAvailable when Linux offers it", () => {
  const m = memory("MemTotal: 100 kB\nMemAvailable:    1024 kB\n");
  assert.equal(m.used, m.total - 1024 * 1024);
});

test("a live reading has all three gauges", async () => {
  const g = await new Gauges().read();
  for (const key of ["cpu", "memory", "disk"]) assert.ok(g[key].share >= 0 && g[key].share <= 1, key);
});

test("cost comes only from a price that was entered, or one the agent reported", () => {
  assert.equal(cost({ input: 1000000, output: 500000 }, { input: 3, output: 15 }), 10.5);
  assert.equal(cost({ input: 10, output: 10 }, null), null);
  assert.equal(cost({ input: 10, output: 10 }, { input: 1, output: null }), null);
  assert.equal(cost({ input: null, output: 10 }, { input: 1, output: 1 }), null);
  assert.equal(cost({ input: 10, output: 10, cost: 0.42 }, null), 0.42);
});

test("the ledger adds up a day and counts replies without a price", () => {
  const store = tempStore();
  const ledger = new Ledger(store);
  const at = new Date(2026, 4, 5, 10);
  ledger.add({ model: "a", input: 10, output: 5, cost: 0.5 }, at);
  ledger.add({ model: "b", input: 1, output: 1, cost: null }, at);
  assert.deepEqual(ledger.today(at), { replies: 2, input: 11, output: 6, cost: 0.5, unpriced: 1 });
  assert.equal(ledger.today(new Date(2026, 4, 6)).replies, 0);
  assert.equal(day(at), "2026-05-05");
});

test("a skill file is read: description on top, instructions below", () => {
  const s = parse('---\nname: tidy\ndescription: "Keeps things tidy."\nextra:\n  nested: 1\n---\n\nDo the thing.\n');
  assert.equal(s.meta.name, "tidy");
  assert.equal(s.meta.description, "Keeps things tidy.");
  assert.equal(s.body, "Do the thing.");
  assert.equal(parse("No front matter").body, "No front matter");
  assert.equal(parse("---\ndescription: >\n  folded over\n  two lines\n---\nBody").meta.description, "folded over two lines");
});

test("skills are found in folders, later folders win, and oversized ones are cut", () => {
  const store = tempStore();
  const a = store.path("a");
  const b = store.path("b");
  mkdirSync(join(a, "one"), { recursive: true });
  mkdirSync(join(b, "one"), { recursive: true });
  mkdirSync(join(b, "empty"), { recursive: true });
  mkdirSync(join(b, "big"), { recursive: true });
  writeFileSync(join(a, "one", "SKILL.md"), "---\ndescription: first\n---\nA");
  writeFileSync(join(b, "one", "SKILL.md"), "---\ndescription: second\n---\nB");
  writeFileSync(join(b, "empty", "SKILL.md"), "---\ndescription: nothing\n---\n");
  writeFileSync(join(b, "big", "SKILL.md"), "x".repeat(30000));
  const found = discover({ dirs: [{ dir: a, source: "x" }, { dir: b, source: "x" }, { dir: store.path("missing"), source: "y" }] });
  assert.deepEqual(found.map((s) => s.id), ["x/one", "x/big"]);
  assert.equal(found[0].body, "B");
  assert.equal(found[1].cut, true);
  assert.equal(found[1].body.length, 24000);
});

test("the bundled skills load, and only chosen ones reach the prompt", () => {
  const all = discover({ dirs: [{ dir: new URL("../skills/", import.meta.url).pathname, source: "tandemdesk" }] });
  assert.ok(all.length >= 3);
  for (const s of all) assert.ok(s.description.length > 20, s.id);
  assert.equal(compose(all, []), "");
  const prompt = compose(all, ["tandemdesk/plain-answer"]);
  assert.match(prompt, /## Skill: plain-answer/);
  assert.doesNotMatch(prompt, /second-opinion/);
});

test("a theme in our format is read, and anything that is not a colour is dropped", () => {
  const t = readTheme({ name: "Mine", appearance: "dark", art: "contours", colors: { canvas: "#101010", text: "red; } body { display:none", accent: "url(http://x)" } }, "mine");
  assert.equal(t.colors.canvas, "#101010");
  assert.match(t.colors.text, /^#/);
  assert.match(t.colors.accent, /^#/);
  assert.equal(t.art, "contours");
  assert.equal(readTheme(null, "x"), null);
});

test("a theme exported from T3 Code is mapped onto the desk's colours", () => {
  const t = readTheme({ name: "Nightfall", appearance: "dark", canvas: "#1a1b26", accent: "#7aa2f7", colors: { text: "#c0caf5", surface: "#1f2335", border: "#ffffff14", error: "#f7768e" } }, "nightfall");
  assert.equal(t.imported, "T3 Code");
  assert.equal(t.colors.canvas, "#1a1b26");
  assert.equal(t.colors.accent, "#7aa2f7");
  assert.equal(t.colors.panel, "#1f2335");
  assert.equal(t.colors.bad, "#f7768e");
  const minimal = readTheme({ name: "Tiny", appearance: "light", canvas: "#ffffff", accent: "#0055aa" }, "tiny");
  assert.equal(minimal.appearance, "light");
  assert.equal(minimal.colors.accent, "#0055aa");
});

test("theme files in the settings folder are listed after the built-in ones", () => {
  const store = tempStore();
  store.write("themes/My Theme.json", { name: "My Theme", colors: { canvas: "#222222" } });
  store.write("themes/slate.json", { name: "Clash" });
  writeFileSync(store.path("themes", "broken.json"), "{nope");
  const list = themes(store);
  assert.deepEqual(list.map((t) => t.id), ["silverline", "slate", "daybreak", "my-theme"]);
  assert.equal(list[1].name, "Slate");
});

test("settings files are private to the user", { skip: process.platform === "win32" }, () => {
  const store = tempStore();
  store.write("keys.json", { a: "b" });
  assert.equal(statSync(store.path("keys.json")).mode & 0o777, 0o600);
  assert.deepEqual(JSON.parse(readFileSync(store.path("keys.json"), "utf8")), { a: "b" });
});

test("replies are split into paragraphs, lists, headings and code", () => {
  const b = blocks("# Title\n\nSome **bold** text\non two lines.\n\n- one\n- two\n\n1. first\n2) second\n\n```js\nconst a = 1;\n\n<script>x</script>\n```\ntail");
  assert.deepEqual(b.map((x) => x.type), ["h", "p", "list", "list", "code", "p"]);
  assert.equal(b[2].ordered, false);
  assert.deepEqual(b[3].items, ["first", "second"]);
  assert.equal(b[4].lang, "js");
  assert.equal(b[4].text, "const a = 1;\n\n<script>x</script>");
  assert.equal(blocks("```\nnever closed").at(-1).text, "never closed");
});

test("the background art is the same every time", () => {
  const a = ridges();
  assert.equal(a.length, 46);
  assert.deepEqual(a, ridges());
  assert.match(a[0].d, /^M-20 /);
});
