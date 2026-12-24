import http from "node:http";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Store } from "../lib/config.mjs";

// A made-up key. If this string ever shows up in a file, a log or a reply to
// the browser, a test fails.
export const SENTINEL = "sk-test-SENTINEL-do-not-leak-0123456789abcdef";

export function tempStore() {
  return new Store(mkdtempSync(join(tmpdir(), "tandemdesk-test-")));
}

// A tiny local service. `handler(req, body, res)` answers each request, and
// every request is recorded so tests can look at what was sent.
export async function mock(handler) {
  const seen = [];
  const server = http.createServer(async (req, res) => {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    let body = null;
    try {
      body = raw ? JSON.parse(raw) : null;
    } catch {}
    seen.push({ method: req.method, url: req.url, headers: req.headers, body });
    handler(req, body, res);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const port = server.address().port;
  return { url: `http://127.0.0.1:${port}`, port, seen, close: () => new Promise((r) => (server.closeAllConnections(), server.close(r))) };
}

export function sendSse(res, events, headers = {}) {
  res.writeHead(200, { "content-type": "text/event-stream", ...headers });
  for (const e of events) {
    if (typeof e === "string") res.write(`data: ${e}\n\n`);
    else if (e.event) res.write(`event: ${e.event}\ndata: ${JSON.stringify(e.data)}\n\n`);
    else res.write(`data: ${JSON.stringify(e)}\n\n`);
  }
  res.end();
}

export async function collect(iterable) {
  const out = [];
  for await (const item of iterable) out.push(item);
  return out;
}

export const text = (events) => events.filter((e) => e.type === "text").map((e) => e.text).join("");
