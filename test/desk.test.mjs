import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Desk } from "../lib/desk.mjs";
import { createServer } from "../lib/server.mjs";
import { mock, sendSse, tempStore, SENTINEL } from "./helpers.mjs";

// Every file under a folder, as one string, for leak checks.
function everything(dir) {
  let out = "";
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    out += statSync(path).isDirectory() ? everything(path) : `\n== ${name}\n${readFileSync(path, "utf8")}`;
  }
  return out;
}

const quick = [{ provider: "demo", model: "demo-quick" }];

function fastDesk(extra = {}) {
  const store = tempStore();
  const desk = new Desk({ store, env: { TANDEMDESK_NO_CLAUDE_SKILLS: "1", ...extra } });
  return { store, desk };
}

test("one prompt goes to every pane, and each pane keeps its own conversation", async () => {
  const { desk } = fastDesk();
  const t = desk.createThread([{ provider: "demo", model: "demo-quick" }, { provider: "demo", model: "demo-careful" }]);
  const events = [];
  const done = await desk.run(t.id, "Hello there", { emit: (e) => events.push(e) });
  assert.equal(done.title, "Hello there");
  for (const pane of done.panes) {
    assert.deepEqual(pane.messages.map((m) => m.role), ["user", "assistant"]);
    assert.match(pane.messages[1].content, /not an AI/);
    assert.ok(pane.messages[1].usage.output > 0);
    assert.equal(pane.messages[1].usage.cost, null);
    assert.equal(pane.messages[1].stop, "end");
  }
  assert.notEqual(done.panes[0].messages[1].content, done.panes[1].messages[1].content);
  assert.equal(events.filter((e) => e.type === "end").length, 2);
  assert.equal(events.at(-1).type, "done");
  assert.equal(events.at(-1).today.replies, 2);
  assert.deepEqual(desk.thread(t.id).panes[0].messages, done.panes[0].messages);
});

test("one model failing does not stop the others, and its failed turn is left out of later history", async () => {
  let calls = 0;
  const api = await mock((req, body, res) => {
    calls++;
    if (calls === 1) {
      res.writeHead(429, { "content-type": "application/json" });
      return res.end(JSON.stringify({ error: { message: "slow down" } }));
    }
    sendSse(res, [{ choices: [{ delta: { content: "second try" }, finish_reason: "stop" }] }, { choices: [], usage: { prompt_tokens: 3, completion_tokens: 2 } }, "[DONE]"]);
  });
  const { desk } = fastDesk();
  const p = desk.saveProvider({ kind: "openai", name: "Local", baseUrl: api.url, models: [{ id: "m1", context: 1000, priceIn: 2, priceOut: 4 }] });
  const t = desk.createThread([{ provider: p.id, model: "m1" }, ...quick]);
  let done = await desk.run(t.id, "first");
  assert.equal(done.panes[0].messages[1].stop, "error");
  assert.match(done.panes[0].messages[1].error.message, /429/);
  assert.match(done.panes[0].messages[1].error.hint, /rate limit/);
  assert.match(done.panes[1].messages[1].content, /Demo reply/);
  done = await desk.run(t.id, "second");
  assert.equal(done.panes[0].messages[3].content, "second try");
  assert.deepEqual(api.seen[1].body.messages, [{ role: "user", content: "second" }]);
  assert.equal(done.panes[0].messages[3].usage.cost, (3 * 2 + 2 * 4) / 1e6);
  assert.equal(done.panes[0].messages[3].usage.context, 1000);
  const again = await desk.run(t.id, "third");
  assert.deepEqual(api.seen[2].body.messages.map((m) => m.content), ["second", "second try", "third"]);
  assert.equal(again.panes[1].messages.length, 6);
  await api.close();
});

test("a saved key never reaches the browser, a thread, the ledger or an error", async () => {
  const api = await mock((req, body, res) => {
    res.writeHead(403, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: { message: `key ${req.headers.authorization} may not use this model` } }));
  });
  const { desk, store } = fastDesk();
  const p = desk.saveProvider({ kind: "openai", name: "Guarded", baseUrl: api.url, models: ["m"] });
  desk.setKey(p.id, SENTINEL);
  const t = desk.createThread([{ provider: p.id, model: "m" }]);
  const events = [];
  await desk.run(t.id, "hi", { emit: (e) => events.push(e) });
  assert.equal(api.seen[0].headers.authorization, `Bearer ${SENTINEL}`);
  assert.ok(!JSON.stringify(desk.state()).includes(SENTINEL), "state");
  assert.ok(!JSON.stringify(events).includes(SENTINEL), "events");
  assert.equal("tail" in desk.state().providers[0].key, false);
  const files = everything(store.dir);
  assert.equal(files.split(SENTINEL).length - 1, 1, "the key is stored exactly once");
  assert.match(files, /== keys\.json\n\{\n  "p_/);
  await assert.rejects(desk.fetchModels(p.id), (error) => !error.message.includes(SENTINEL) && /403/.test(error.message));
  desk.removeProvider(p.id);
  assert.ok(!everything(store.dir).includes(SENTINEL), "removing a provider deletes its key");
  await api.close();
});

test("a key that looks wrong is refused, and agents take no key", () => {
  const { desk } = fastDesk();
  const p = desk.saveProvider({ kind: "openai", name: "X", baseUrl: "https://x.example" });
  assert.throws(() => desk.setKey(p.id, "short"), /does not look like/);
  assert.throws(() => desk.setKey(p.id, "has spaces in the key"), /does not look like/);
  assert.throws(() => desk.setKey("demo", SENTINEL), /does not use a key/);
  const a = desk.saveProvider({ kind: "agent", agent: "claude", name: "CC" });
  assert.throws(() => desk.setKey(a.id, SENTINEL), /does not use a key/);
});

test("fetching models keeps prices and sizes that were typed in", async () => {
  const api = await mock((req, body, res) => res.end(JSON.stringify({ data: [{ id: "a", context_length: 500 }, { id: "b" }] })));
  const { desk } = fastDesk();
  const p = desk.saveProvider({ kind: "openai", name: "L", baseUrl: api.url, models: [{ id: "a", priceIn: 1, priceOut: 2 }] });
  await desk.fetchModels(p.id);
  assert.deepEqual(desk.provider(p.id).models, [{ id: "a", context: 500, priceIn: 1, priceOut: 2 }, { id: "b", context: null, priceIn: null, priceOut: null }]);
  await api.close();
});

test("changing a pane's model starts it fresh; an unchanged pane keeps its history", async () => {
  const { desk } = fastDesk();
  const t = desk.createThread([{ provider: "demo", model: "demo-quick" }, { provider: "demo", model: "demo-careful" }]);
  await desk.run(t.id, "hi");
  const next = desk.setPanes(t.id, [{ provider: "demo", model: "demo-careful" }, { provider: "demo", model: "demo-quick" }, { provider: "demo", model: "demo-quick" }]);
  assert.deepEqual(next.panes.map((p) => p.messages.length), [2, 2, 0]);
  assert.throws(() => desk.setPanes(t.id, []), /at least one/);
  assert.throws(() => desk.setPanes(t.id, Array(5).fill(quick[0])), /up to 4/);
  assert.throws(() => desk.setPanes(t.id, [{ provider: "nope", model: "x" }]), /no longer exists/);
});

test("stopping ends a reply and says so", async () => {
  const { desk } = fastDesk();
  const t = desk.createThread([{ provider: "demo", model: "demo-careful" }]);
  const done = desk.run(t.id, "a long one", { emit: (e) => e.type === "text" && desk.stop(t.id) });
  await assert.rejects(desk.run(t.id, "at the same time"), /already replying/);
  const reply = (await done).panes[0].messages[1];
  assert.equal(reply.stop, "stopped");
  assert.ok(reply.content.length > 0 && reply.content.length < 200);
  assert.equal(desk.stop(t.id), false);
});

test("chosen skills are given to the model as its instructions", async () => {
  const api = await mock((req, body, res) => sendSse(res, [{ choices: [{ delta: { content: "ok" }, finish_reason: "stop" }] }, "[DONE]"]));
  const { desk, store } = fastDesk();
  mkdirSync(store.path("skills", "house-style"), { recursive: true });
  writeFileSync(store.path("skills", "house-style", "SKILL.md"), "---\ndescription: Our house style.\n---\nAlways sign off with a haiku.");
  const p = desk.saveProvider({ kind: "openai", name: "L", baseUrl: api.url, models: ["m"] });
  const t = desk.createThread([{ provider: p.id, model: "m" }]);
  assert.ok(desk.state().skills.some((s) => s.id === "yours/house-style" && !("body" in s)));
  await desk.run(t.id, "hi", { skills: ["yours/house-style"] });
  assert.match(api.seen[0].body.messages[0].content, /## Skill: house-style\n\nAlways sign off with a haiku\./);
  await desk.run(t.id, "again", { skills: [] });
  assert.equal(api.seen[1].body.messages[0].role, "user");
  await api.close();
});

test("settings are checked before they are saved", () => {
  const { desk, store } = fastDesk();
  assert.equal(desk.saveSettings({ budgetDaily: "5" }).budgetDaily, 5);
  assert.equal(desk.saveSettings({ budgetDaily: "" }).budgetDaily, null);
  assert.throws(() => desk.saveSettings({ workdir: "/no/such/folder/anywhere" }), /does not exist/);
  assert.equal(desk.saveSettings({ workdir: store.dir }).workdir, store.dir);
  assert.equal(desk.state().today.budget, null);
});

// ---- the web server ---------------------------------------------------------
async function serve() {
  const app = createServer({ store: tempStore(), env: { TANDEMDESK_NO_CLAUDE_SKILLS: "1" } });
  const { url, port } = await app.listen(0);
  const call = (path, { method = "GET", body, headers = {} } = {}) => fetch(url.replace(/\/$/, "") + path, { method, headers: { "x-tandemdesk-token": app.token, ...(body ? { "content-type": "application/json" } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
  return { app, url, port, call };
}

test("the page loads with a strict content policy and carries the token", async () => {
  const { app, url } = await serve();
  const res = await fetch(url);
  const html = await res.text();
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-security-policy"), /default-src 'none'/);
  assert.match(res.headers.get("content-security-policy"), /script-src 'self'/);
  assert.ok(html.includes(`content="${app.token}"`));
  assert.ok(!html.includes("__TOKEN__"));
  for (const path of ["/app.js", "/app.css", "/render.js", "/art.js", "/icon.svg"]) assert.equal((await fetch(url + path.slice(1))).status, 200, path);
  for (const path of ["/../package.json", "/%2e%2e/package.json", "/lib/server.mjs", "/app.js.map"]) assert.equal((await fetch(url + path.slice(1))).status, 404, path);
  await app.close();
});

test("requests without the token, from another site, or for another host name are refused", async () => {
  const { app, url, port, call } = await serve();
  assert.equal((await fetch(`${url}api/state`)).status, 403);
  assert.equal((await call("/api/state", { headers: { "x-tandemdesk-token": "wrong" } })).status, 403);
  assert.equal((await call("/api/state", { headers: { origin: "https://evil.example" } })).status, 403);
  assert.equal((await call("/api/state", { headers: { origin: `http://127.0.0.1:${port}` } })).status, 200);
  // A page on another site that points its own name at this machine.
  const rebound = await new Promise((resolve, reject) => {
    import("node:http").then(({ default: http }) => {
      http.get({ host: "127.0.0.1", port, path: "/api/state", headers: { host: "evil.example", "x-tandemdesk-token": app.token } }, (res) => resolve(res.statusCode)).on("error", reject);
    });
  });
  assert.equal(rebound, 403);
  assert.equal((await call("/api/nothing")).status, 404);
  assert.equal((await call("/api/threads/t_000000000000")).status, 404);
  assert.equal((await call("/api/providers", { method: "POST", body: { kind: "openai", name: "x", baseUrl: "nope" } })).status, 502);
  await app.close();
});

test("a whole run works over the web: add a thread, stream the replies, read them back", async () => {
  const { app, call } = await serve();
  const state = await (await call("/api/state")).json();
  assert.deepEqual(state.providers.map((p) => p.id), ["demo"]);
  assert.equal(state.themes[0].id, "silverline");
  assert.ok(state.presets.length >= 12);
  const thread = await (await call("/api/threads", { method: "POST", body: { panes: [{ provider: "demo", model: "demo-quick" }, { provider: "demo", model: "demo-quick" }] } })).json();
  const res = await call(`/api/threads/${thread.id}/run`, { method: "POST", body: { prompt: "over http" } });
  assert.match(res.headers.get("content-type"), /text\/event-stream/);
  const events = (await res.text()).split("\n\n").filter(Boolean).map((b) => JSON.parse(b.replace(/^data: /, "")));
  assert.equal(events.filter((e) => e.type === "end").length, 2);
  assert.ok(events.some((e) => e.type === "text"));
  assert.equal(events.at(-1).type, "done");
  const saved = await (await call(`/api/threads/${thread.id}`)).json();
  assert.match(saved.panes[1].messages[1].content, /over http/);
  assert.equal((await (await call("/api/state")).json()).threads[0].title, "over http");
  assert.equal((await call(`/api/threads/${thread.id}/run`, { method: "POST", body: { prompt: "  " } })).status, 400);
  assert.equal((await call(`/api/threads/${thread.id}`, { method: "DELETE" })).status, 200);
  assert.equal((await call(`/api/threads/${thread.id}`)).status, 404);
  await app.close();
});

test("a key saved over the web is never sent back", async () => {
  const { app, call } = await serve();
  const p = await (await call("/api/providers", { method: "POST", body: { kind: "openai", name: "Mine", baseUrl: "https://api.example.com/v1", keyEnv: "" } })).json();
  assert.equal((await call(`/api/providers/${p.id}/key`, { method: "PUT", body: { key: SENTINEL } })).status, 200);
  const state = await (await call("/api/state")).text();
  assert.ok(!state.includes(SENTINEL));
  assert.doesNotMatch(state, /cdef/);
  assert.equal((await call(`/api/providers/${p.id}/key`, { method: "DELETE" })).status, 200);
  assert.match(await (await call("/api/state")).text(), /"has":false/);
  await app.close();
});

test("the gauges stream sends live readings", async () => {
  const { app, call } = await serve();
  const res = await call("/api/gauges");
  const reader = res.body.getReader();
  const first = new TextDecoder().decode((await reader.read()).value);
  await reader.cancel();
  const g = JSON.parse(first.split("\n\n")[0].replace(/^data: /, ""));
  assert.ok(g.cpu.cores >= 1);
  assert.ok(g.memory.total > 0);
  assert.equal(g.today.replies, 0);
  await app.close();
});

test("closing the page mid-reply stops the models", async () => {
  const { app, call } = await serve();
  const thread = await (await call("/api/threads", { method: "POST", body: { panes: [{ provider: "demo", model: "demo-careful" }] } })).json();
  const stopper = new AbortController();
  const res = await fetch(`http://127.0.0.1:${app.server.address().port}/api/threads/${thread.id}/run`, { method: "POST", signal: stopper.signal, headers: { "x-tandemdesk-token": app.token, "content-type": "application/json" }, body: JSON.stringify({ prompt: "long" }) });
  const reader = res.body.getReader();
  await reader.read();
  stopper.abort();
  for (let i = 0; i < 100 && app.desk.running.size; i++) await new Promise((r) => setTimeout(r, 20));
  assert.equal(app.desk.running.size, 0);
  assert.equal(app.desk.thread(thread.id).panes[0].messages[1].stop, "stopped");
  await app.close();
});

test("a prompt for one column goes to that column only, while another column is still replying", async () => {
  const { desk } = fastDesk();
  const t = desk.createThread([{ provider: "demo", model: "demo-careful" }, { provider: "demo", model: "demo-quick" }]);
  const [slow, fast] = t.panes.map((p) => p.id);
  const first = desk.run(t.id, "for the slow one", { panes: [slow] });
  assert.equal(desk.busy(t.id, [slow]), true);
  assert.equal(desk.busy(t.id, [fast]), false);
  await assert.rejects(desk.run(t.id, "again", { panes: [slow] }), /already replying/);
  await assert.rejects(desk.run(t.id, "to all", {}), /already replying/);
  const seen = [];
  await desk.run(t.id, "for the fast one", { panes: [fast], emit: (e) => seen.push(e) });
  assert.ok(seen.every((e) => e.pane === undefined || e.pane === fast));
  await first;
  const saved = desk.thread(t.id);
  assert.deepEqual(saved.panes[0].messages.map((m) => [m.role, m.role === "user" ? m.content : "reply"]), [["user", "for the slow one"], ["assistant", "reply"]]);
  assert.deepEqual(saved.panes[1].messages.map((m) => [m.role, m.role === "user" ? m.content : "reply"]), [["user", "for the fast one"], ["assistant", "reply"]]);
  assert.match(saved.panes[1].messages[1].content, /for the fast one/);
  assert.equal(desk.busy(t.id), false);
  await assert.rejects(desk.run(t.id, "x", { panes: ["n_000000000000"] }), /No such column/);
});
