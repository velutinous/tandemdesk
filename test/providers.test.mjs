import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { run, models, checkUrl, normalise, scrub, Keys, ProviderError, PRESETS, isLoopback } from "../lib/providers/index.mjs";
import { split, plan, transcript, readClaude, readCodex } from "../lib/providers/agent.mjs";
import { mock, sendSse, collect, text, tempStore, SENTINEL } from "./helpers.mjs";

const FAKE = fileURLToPath(new URL("./fake-agent.mjs", import.meta.url));
const user = (content) => [{ role: "user", content }];

// ---- the rules that protect a key ------------------------------------------
test("a key is never sent over plain http to another machine", () => {
  assert.throws(() => checkUrl("http://api.example.com/v1", true), /plain http/);
  assert.ok(checkUrl("http://api.example.com/v1", false));
  assert.ok(checkUrl("http://127.0.0.1:1234/v1", true));
  assert.ok(checkUrl("http://localhost:11434", true));
  assert.ok(checkUrl("https://api.example.com/v1", true));
  assert.throws(() => checkUrl("ftp://example.com", false), /http/);
  assert.throws(() => checkUrl("not a url", false), /valid URL/);
  assert.throws(() => checkUrl("https://user:pw@example.com", false), /name or password/);
  assert.equal(isLoopback("LOCALHOST"), true);
  assert.equal(isLoopback("localhost.evil.com"), false);
});

test("the run itself refuses before any request is made", async () => {
  const p = { kind: "openai", baseUrl: "http://203.0.113.9/v1" };
  await assert.rejects(collect(run(p, { model: "m", messages: user("hi"), key: SENTINEL })), /plain http/);
});

test("a redirect is refused, so a key cannot be carried to another host", async () => {
  const thief = await mock((req, body, res) => res.end("{}"));
  const front = await mock((req, body, res) => {
    res.writeHead(307, { location: `${thief.url}/chat/completions` });
    res.end();
  });
  const p = { kind: "openai", baseUrl: front.url };
  await assert.rejects(collect(run(p, { model: "m", messages: user("hi"), key: SENTINEL })), ProviderError);
  assert.equal(thief.seen.length, 0);
  await front.close();
  await thief.close();
});

test("keys: the environment wins, and the browser only ever sees the last four characters", () => {
  const store = tempStore();
  const keys = new Keys(store, { MY_KEY: "env-key-0000000000" });
  const p = { id: "p_1", keyEnv: "MY_KEY" };
  keys.set("p_1", SENTINEL);
  assert.deepEqual(keys.get(p), { key: "env-key-0000000000", from: "environment" });
  const saved = new Keys(store, {});
  assert.equal(saved.get(p).key, SENTINEL);
  assert.deepEqual(saved.status(p), { has: true, from: "saved", tail: "cdef" });
  assert.ok(!JSON.stringify(saved.status(p)).includes(SENTINEL));
  saved.remove("p_1");
  assert.deepEqual(saved.status(p), { has: false, from: null, tail: null });
});

test("keys are scrubbed out of any text", () => {
  assert.equal(scrub(`bad key ${SENTINEL} sent`, SENTINEL), "bad key [key hidden] sent");
  assert.ok(!scrub("Incorrect API key provided: sk-abcdefghijklmnopqrstuvwxyz", null).includes("abcdefghijkl"));
  assert.ok(!scrub("header was Bearer abcdefghijklmnopqrstuvwxyz012345", null).includes("abcdefghijkl"));
});

test("what the add dialog sends is cleaned up", () => {
  const p = normalise({ kind: "openai", name: "  Mine ", baseUrl: "https://x.example/v1///", keyEnv: "MY_KEY", models: ["a", { id: "b", context: "8000", priceIn: "1.5", priceOut: "" }, { id: "a" }, { id: "" }] });
  assert.equal(p.name, "Mine");
  assert.equal(p.baseUrl, "https://x.example/v1");
  assert.deepEqual(p.models, [{ id: "a", context: null, priceIn: null, priceOut: null }, { id: "b", context: 8000, priceIn: 1.5, priceOut: null }]);
  assert.throws(() => normalise({ kind: "openai", name: "x", baseUrl: "https://x", keyEnv: "bad name" }), /environment variable/);
  assert.throws(() => normalise({ kind: "nope", name: "x" }), /Unknown/);
  assert.throws(() => normalise({ kind: "demo", name: "x" }), /Unknown/);
  assert.throws(() => normalise({ kind: "openai", name: "", baseUrl: "https://x" }), /name/);
  assert.throws(() => normalise({ kind: "agent", agent: "custom", name: "x", command: " " }), /command/);
  assert.equal(normalise({ kind: "agent", agent: "claude", name: "CC" }).agent, "claude");
});

test("every ready-made entry is valid once its blanks are filled", () => {
  for (const preset of PRESETS) {
    const filled = { ...preset, baseUrl: preset.baseUrl || "https://example.com/v1", command: preset.command || "x {prompt}" };
    const p = normalise(filled);
    assert.equal(p.kind, preset.kind, preset.preset);
    if (p.baseUrl && !/127\.0\.0\.1/.test(p.baseUrl)) assert.match(p.baseUrl, /^https:/, preset.preset);
  }
});

// ---- OpenAI-compatible ------------------------------------------------------
test("OpenAI format: text, token counts and limits are read from the stream", async () => {
  const api = await mock((req, body, res) => {
    if (req.url === "/v1/models") return res.end(JSON.stringify({ data: [{ id: "zeta" }, { id: "alpha", context_length: 4096 }] }));
    sendSse(res, [{ choices: [{ delta: { role: "assistant", content: "" } }] }, { choices: [{ delta: { content: "Hel" } }] }, { choices: [{ delta: { content: "lo" }, finish_reason: "stop" }] }, { choices: [], usage: { prompt_tokens: 12, completion_tokens: 2 } }, "[DONE]"], { "x-ratelimit-limit-requests": "60", "x-ratelimit-remaining-requests": "59", "x-ratelimit-reset-requests": "1s" });
  });
  const p = { kind: "openai", baseUrl: `${api.url}/v1` };
  const events = await collect(run(p, { model: "alpha", system: "Be brief.", messages: user("hi"), key: SENTINEL }));
  assert.equal(text(events), "Hello");
  assert.deepEqual(events.find((e) => e.type === "usage"), { type: "usage", input: 12, output: 2 });
  assert.equal(events.find((e) => e.type === "limits").bars[0].limit, 60);
  assert.deepEqual(events.at(-1), { type: "stop", reason: "end" });
  const sent = api.seen[0];
  assert.equal(sent.url, "/v1/chat/completions");
  assert.equal(sent.headers.authorization, `Bearer ${SENTINEL}`);
  assert.deepEqual(sent.body.messages, [{ role: "system", content: "Be brief." }, { role: "user", content: "hi" }]);
  assert.equal(sent.body.stream, true);
  assert.deepEqual(await models(p, SENTINEL), [{ id: "alpha", context: 4096 }, { id: "zeta", context: null }]);
  await api.close();
});

test("OpenAI format: a server that rejects the token-count option gets a second try without it", async () => {
  const api = await mock((req, body, res) => {
    if (body.stream_options) {
      res.writeHead(400, { "content-type": "application/json" });
      return res.end(JSON.stringify({ error: { message: "unknown field stream_options" } }));
    }
    sendSse(res, [{ choices: [{ delta: { content: "ok" }, finish_reason: "length" }] }, "[DONE]"]);
  });
  const events = await collect(run({ kind: "openai", baseUrl: api.url }, { model: "m", messages: user("hi") }));
  assert.equal(text(events), "ok");
  assert.equal(events.at(-1).reason, "length");
  assert.equal(api.seen.length, 2);
  assert.equal(api.seen[0].headers.authorization, undefined);
  await api.close();
});

test("a rejected key gives a plain message, a hint, and never the key itself", async () => {
  const api = await mock((req, body, res) => {
    res.writeHead(401, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: { message: `Incorrect API key provided: ${SENTINEL}` } }));
  });
  await assert.rejects(collect(run({ kind: "openai", baseUrl: api.url }, { model: "m", messages: user("hi"), key: SENTINEL })), (error) => {
    assert.ok(error instanceof ProviderError);
    assert.equal(error.status, 401);
    assert.match(error.hint, /rejected the key/);
    assert.ok(!error.message.includes(SENTINEL));
    return true;
  });
  await api.close();
});

test("a service that is not running is reported plainly", async () => {
  const api = await mock(() => {});
  await api.close();
  await assert.rejects(collect(run({ kind: "openai", baseUrl: api.url }, { model: "m", messages: user("hi") })), /Could not reach 127\.0\.0\.1/);
});

test("stopping ends the stream straight away", async () => {
  const api = await mock((req, body, res) => {
    res.writeHead(200, { "content-type": "text/event-stream" });
    res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: "one" } }] })}\n\n`);
  });
  const stopper = new AbortController();
  const got = [];
  await assert.rejects(async () => {
    for await (const e of run({ kind: "openai", baseUrl: api.url }, { model: "m", messages: user("hi"), signal: stopper.signal })) {
      got.push(e);
      stopper.abort();
    }
  }, { name: "AbortError" });
  assert.equal(text(got), "one");
  await api.close();
});

// ---- Gemini -------------------------------------------------------------------
test("Gemini: the conversation is sent in Google's shape and the reply is read back", async () => {
  const api = await mock((req, body, res) => {
    if (req.url.startsWith("/v1beta/models?")) return res.end(JSON.stringify({ models: [{ name: "models/gemini-x", inputTokenLimit: 1000000, supportedGenerationMethods: ["generateContent"] }, { name: "models/embed-y", supportedGenerationMethods: ["embedContent"] }] }));
    sendSse(res, [{ candidates: [{ content: { parts: [{ text: "thinking", thought: true }, { text: "Bon" }] } }] }, { candidates: [{ content: { parts: [{ text: "jour" }] }, finishReason: "STOP" }], usageMetadata: { promptTokenCount: 4, candidatesTokenCount: 2, thoughtsTokenCount: 5 } }]);
  });
  const p = { kind: "gemini", baseUrl: `${api.url}/v1beta` };
  const events = await collect(run(p, { model: "models/gemini-x", system: "French.", messages: [{ role: "user", content: "a" }, { role: "assistant", content: "b" }, { role: "user", content: "c" }], key: SENTINEL }));
  assert.equal(text(events), "Bonjour");
  assert.deepEqual(events.find((e) => e.type === "usage"), { type: "usage", input: 4, output: 7 });
  const sent = api.seen[0];
  assert.equal(sent.url, "/v1beta/models/gemini-x:streamGenerateContent?alt=sse");
  assert.equal(sent.headers["x-goog-api-key"], SENTINEL);
  assert.ok(!sent.url.includes(SENTINEL));
  assert.deepEqual(sent.body.contents.map((c) => c.role), ["user", "model", "user"]);
  assert.deepEqual(sent.body.systemInstruction, { parts: [{ text: "French." }] });
  assert.deepEqual(await models(p, SENTINEL), [{ id: "gemini-x", context: 1000000 }]);
  await api.close();
});

// ---- Ollama -------------------------------------------------------------------
test("Ollama: a local model streams line by line and costs nothing", async () => {
  const api = await mock((req, body, res) => {
    if (req.url === "/api/tags") return res.end(JSON.stringify({ models: [{ name: "llama3:latest" }] }));
    res.writeHead(200, { "content-type": "application/x-ndjson" });
    res.write(JSON.stringify({ message: { content: "Hi" }, done: false }) + "\n");
    res.end(JSON.stringify({ message: { content: " there" }, done: true, prompt_eval_count: 8, eval_count: 3 }) + "\n");
  });
  const p = { kind: "ollama", baseUrl: api.url };
  const events = await collect(run(p, { model: "llama3:latest", messages: user("hi") }));
  assert.equal(text(events), "Hi there");
  assert.deepEqual(events.find((e) => e.type === "usage"), { type: "usage", input: 8, output: 3, cost: 0 });
  assert.equal(api.seen[0].url, "/api/chat");
  assert.deepEqual(await models(p, null), [{ id: "llama3:latest", context: null }]);
  await api.close();
});

// ---- Anthropic, through the official SDK ---------------------------------------
function claudeStream(res, { stop = "end_turn", headers = {} } = {}) {
  sendSse(
    res,
    [
      { event: "message_start", data: { type: "message_start", message: { id: "msg_1", type: "message", role: "assistant", model: "x", content: [], stop_reason: null, usage: { input_tokens: 20, cache_read_input_tokens: 5, output_tokens: 1 } } } },
      { event: "content_block_start", data: { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } } },
      { event: "content_block_delta", data: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Hello " } } },
      { event: "content_block_delta", data: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "there" } } },
      { event: "content_block_stop", data: { type: "content_block_stop", index: 0 } },
      { event: "message_delta", data: { type: "message_delta", delta: { stop_reason: stop }, usage: { output_tokens: 9 } } },
      { event: "message_stop", data: { type: "message_stop" } },
    ],
    headers,
  );
}

test("Claude: text, token counts and limits come through the SDK", async () => {
  const api = await mock((req, body, res) => claudeStream(res, { headers: { "anthropic-ratelimit-requests-limit": "100", "anthropic-ratelimit-requests-remaining": "25", "anthropic-ratelimit-requests-reset": "2030-01-01T00:00:00Z" } }));
  const p = { kind: "anthropic", baseUrl: api.url };
  const events = await collect(run(p, { model: "claude-opus-4-8", system: "Be kind.", messages: user("hi"), key: SENTINEL }));
  assert.equal(text(events), "Hello there");
  assert.deepEqual(events.find((e) => e.type === "usage"), { type: "usage", input: 25, output: 9 });
  assert.equal(events.find((e) => e.type === "limits").bars[0].used, 0.75);
  assert.deepEqual(events.at(-1), { type: "stop", reason: "end" });
  const sent = api.seen[0];
  assert.equal(sent.url, "/v1/messages");
  // The SDK chooses the header; either way the key goes only to this host.
  assert.ok(sent.headers["x-api-key"] === SENTINEL || sent.headers.authorization === `Bearer ${SENTINEL}`);
  assert.equal(sent.body.system, "Be kind.");
  assert.equal(sent.body.stream, true);
  assert.equal(sent.body.fallbacks, undefined);
  assert.equal(sent.body.temperature, undefined);
  assert.equal(sent.body.thinking, undefined);
  await api.close();
});

test("Claude: newer models ask the API to hand a declined request to another model", async () => {
  const api = await mock((req, body, res) => claudeStream(res));
  await collect(run({ kind: "anthropic", baseUrl: api.url }, { model: "claude-opus-5-6", messages: user("hi"), key: SENTINEL }));
  assert.equal(api.seen[0].body.fallbacks, "default");
  assert.match(api.seen[0].headers["anthropic-beta"], /server-side-fallback-2026-07-01/);
  await collect(run({ kind: "anthropic", baseUrl: api.url, fallbacks: false }, { model: "claude-opus-5-6", messages: user("hi"), key: SENTINEL }));
  assert.equal(api.seen[1].body.fallbacks, undefined);
  assert.equal(api.seen[1].headers["anthropic-beta"], undefined);
  await api.close();
});

test("Claude: a declined request is reported as declined, not as an empty answer", async () => {
  const api = await mock((req, body, res) => claudeStream(res, { stop: "refusal" }));
  const events = await collect(run({ kind: "anthropic", baseUrl: api.url }, { model: "claude-opus-4-8", messages: user("hi"), key: SENTINEL }));
  assert.equal(events.at(-1).reason, "refused");
  await api.close();
});

test("Claude: a rejected key gives a hint and never the key", async () => {
  const api = await mock((req, body, res) => {
    res.writeHead(401, { "content-type": "application/json" });
    res.end(JSON.stringify({ type: "error", error: { type: "authentication_error", message: `invalid x-api-key ${SENTINEL}` } }));
  });
  await assert.rejects(collect(run({ kind: "anthropic", baseUrl: api.url }, { model: "claude-opus-4-8", messages: user("hi"), key: SENTINEL })), (error) => {
    assert.equal(error.status, 401);
    assert.match(error.hint, /rejected the key/);
    assert.ok(!error.message.includes(SENTINEL));
    return true;
  });
  await api.close();
});

test("Claude: the model list comes from the API", async () => {
  const api = await mock((req, body, res) => res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ data: [{ id: "claude-a", type: "model", display_name: "A", created_at: "2026-01-01T00:00:00Z", max_input_tokens: 1000000 }], has_more: false, first_id: "claude-a", last_id: "claude-a" })));
  assert.deepEqual(await models({ kind: "anthropic", baseUrl: api.url }, SENTINEL), [{ id: "claude-a", context: 1000000 }]);
  assert.match(api.seen[0].url, /^\/v1\/models/);
  await api.close();
});

// ---- agents on this computer ------------------------------------------------
test("a command is split into arguments without a shell", () => {
  assert.deepEqual(split(`my-agent --flag "two words" 'it''s' {prompt}`), ["my-agent", "--flag", "two words", "its", "{prompt}"]);
  assert.deepEqual(split('a ""'), ["a", ""]);
  assert.throws(() => split('a "open'), /never closed/);
});

test("each agent is started the way its own command line expects", () => {
  const req = { model: "default", messages: user("hello") };
  const claude = plan({ agent: "claude" }, req);
  assert.deepEqual([claude.cmd, ...claude.args], ["claude", "-p", "--output-format", "stream-json", "--verbose"]);
  assert.equal(claude.stdin, "hello");
  const resumed = plan({ agent: "claude" }, { model: "opus", session: "s1", system: "Skill text", messages: [...user("a"), { role: "assistant", content: "b" }, ...user("next")] });
  assert.deepEqual(resumed.args.slice(-4), ["--model", "opus", "--resume", "s1"]);
  assert.equal(resumed.stdin, "next");
  assert.deepEqual(plan({ agent: "codex" }, req).args, ["exec", "--json", "-"]);
  assert.deepEqual(plan({ agent: "codex" }, { ...req, session: "t1" }).args, ["exec", "resume", "t1", "--json", "-"]);
  assert.deepEqual(plan({ agent: "gemini" }, { ...req, model: "g-2" }).args, ["-m", "g-2"]);
  const custom = plan({ agent: "custom", command: "tool --ask {prompt} --m {model}" }, { model: "x", system: "S", messages: user("--help; rm -rf /") });
  assert.deepEqual(custom.args, ["--ask", "S\n\n--help; rm -rf /", "--m", "x"]);
  assert.equal(custom.stdin, "");
  assert.equal(plan({ agent: "custom", command: "tool" }, req).stdin, "hello");
});

test("earlier turns are written out for agents that cannot resume", () => {
  assert.equal(transcript(user("one")), "one");
  assert.match(transcript([...user("one"), { role: "assistant", content: "two" }, ...user("three")]), /User: one\n\nAssistant: two\n\nNow answer this:\n\nthree/);
});

test("Claude Code's output lines are understood", () => {
  assert.deepEqual(readClaude('{"type":"system","subtype":"init","session_id":"abc"}'), [{ type: "session", id: "abc" }]);
  assert.deepEqual(readClaude('{"type":"assistant","message":{"content":[{"type":"text","text":"hi"},{"type":"tool_use","name":"Bash","input":{"command":"ls"}}]}}'), [{ type: "text", text: "hi" }, { type: "note", text: "Used Bash: ls" }]);
  assert.deepEqual(readClaude('{"type":"result","is_error":true,"result":"Credit balance is too low","usage":{}}').at(-1), { type: "error", text: "Credit balance is too low" });
  assert.deepEqual(readClaude("not json"), []);
});

test("Codex's output lines are understood", () => {
  assert.deepEqual(readCodex('{"type":"thread.started","thread_id":"t"}'), [{ type: "session", id: "t" }]);
  assert.deepEqual(readCodex('{"type":"item.completed","item":{"type":"agent_message","text":"done"}}'), [{ type: "text", text: "done\n\n" }]);
  assert.deepEqual(readCodex("a plain line"), [{ type: "text", text: "a plain line\n" }]);
});

const fake = (mode) => ({ spawner: (cmd, args, options) => spawn(process.execPath, [FAKE, mode, ...args], options) });

test("an agent in Claude Code's format runs end to end", async () => {
  const events = await collect(run({ kind: "agent", agent: "claude" }, { model: "default", messages: user("ping") }, fake("claude")));
  assert.equal(text(events), "Heard: ping");
  assert.deepEqual(events.find((e) => e.type === "session"), { type: "session", id: "sess-123" });
  assert.deepEqual(events.find((e) => e.type === "note"), { type: "note", text: "Used Read: README.md" });
  assert.deepEqual(events.find((e) => e.type === "usage"), { type: "usage", input: 100, output: 7, cost: 0.0123 });
  assert.deepEqual(events.at(-1), { type: "stop", reason: "end" });
});

test("an agent in Codex's format runs end to end", async () => {
  const events = await collect(run({ kind: "agent", agent: "codex" }, { model: "default", messages: user("ping") }, fake("codex")));
  assert.equal(text(events).trim(), "Heard: ping");
  assert.deepEqual(events.find((e) => e.type === "usage"), { type: "usage", input: 10, output: 3 });
  assert.equal(events.find((e) => e.type === "note").text, "Ran: ls");
});

test("a custom command gets the prompt as one argument, however odd the prompt", async () => {
  const nasty = '"; echo pwned; $(id) `id` --flag\nsecond line';
  const p = { kind: "agent", agent: "custom", command: `${process.execPath} ${FAKE} args --say {prompt}` };
  const events = await collect(run(p, { model: "default", messages: user(nasty) }));
  assert.deepEqual(JSON.parse(text(events)), { args: ["--say", nasty], input: "" });
});

test("an agent that is not installed, or fails, is explained", async () => {
  await assert.rejects(collect(run({ kind: "agent", agent: "custom", command: "tandemdesk-no-such-command-xyz" }, { model: "default", messages: user("x") })), /not installed/);
  await assert.rejects(collect(run({ kind: "agent", agent: "claude" }, { model: "default", messages: user("x") }, fake("fail"))), (error) => {
    assert.match(error.message, /exit code 3/);
    assert.match(error.hint, /not signed in/);
    return true;
  });
});

test("stopping an agent ends its process", async () => {
  const stopper = new AbortController();
  let child;
  const deps = { spawner: (cmd, args, options) => (child = spawn(process.execPath, [FAKE, "hang"], options)) };
  await assert.rejects(async () => {
    for await (const e of run({ kind: "agent", agent: "gemini" }, { model: "default", messages: user("x"), signal: stopper.signal }, deps)) {
      if (e.type === "text") stopper.abort();
    }
  }, { name: "AbortError" });
  assert.ok(child.killed);
});
