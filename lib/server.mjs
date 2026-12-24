// The local web server. It listens on this computer only, checks every
// request really comes from the desk's own page, and never sends a key back.
import http from "node:http";
import { readFileSync } from "node:fs";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { Desk, DeskError } from "./desk.mjs";
import { Gauges } from "./gauges.mjs";
import { ProviderError, scrub } from "./providers/index.mjs";

const WEB = fileURLToPath(new URL("../web/", import.meta.url));
const FILES = {
  "/": ["index.html", "text/html; charset=utf-8"],
  "/app.css": ["app.css", "text/css; charset=utf-8"],
  "/app.js": ["app.js", "text/javascript; charset=utf-8"],
  "/render.js": ["render.js", "text/javascript; charset=utf-8"],
  "/art.js": ["art.js", "text/javascript; charset=utf-8"],
  "/icon.svg": ["icon.svg", "image/svg+xml"],
};
const HEADERS = {
  "content-security-policy": "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "cache-control": "no-store",
};
const MAX_BODY = 1024 * 1024;

function same(a, b) {
  const x = Buffer.from(String(a || ""));
  const y = Buffer.from(String(b || ""));
  return x.length === y.length && timingSafeEqual(x, y);
}

async function body(req) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) throw new DeskError("That request is too large.", 413);
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (!value || typeof value !== "object") throw new Error();
    return value;
  } catch {
    throw new DeskError("The request was not valid JSON.");
  }
}

export function createServer({ store, env = process.env, deps = {}, token = randomBytes(24).toString("base64url") } = {}) {
  const desk = new Desk({ store, env, deps });
  const gauges = new Gauges(desk.settings().workdir || undefined);
  let port = 0;

  const json = (res, status, value) => {
    res.writeHead(status, { ...HEADERS, "content-type": "application/json; charset=utf-8" });
    res.end(JSON.stringify(value));
  };
  const events = (res) => {
    res.writeHead(200, { ...HEADERS, "content-type": "text/event-stream; charset=utf-8", "x-accel-buffering": "no" });
    return (value) => res.writable && res.write(`data: ${JSON.stringify(value)}\n\n`);
  };

  async function api(req, res, url) {
    const path = url.pathname;
    const method = req.method;
    const m = (re) => re.exec(path);
    let hit;
    if (method === "GET" && path === "/api/state") return json(res, 200, desk.state());
    if (method === "GET" && path === "/api/gauges") {
      const send = events(res);
      const tick = async () => send({ ...(await gauges.read()), today: desk.today() });
      await tick();
      const timer = setInterval(tick, 1500);
      req.on("close", () => clearInterval(timer));
      return;
    }
    if (method === "PUT" && path === "/api/settings") return json(res, 200, desk.saveSettings(await body(req)));
    if (method === "POST" && path === "/api/providers") return json(res, 200, desk.saveProvider(await body(req)));
    if ((hit = m(/^\/api\/providers\/([\w-]+)$/)) && method === "DELETE") return json(res, 200, (desk.removeProvider(hit[1]), { ok: true }));
    if ((hit = m(/^\/api\/providers\/([\w-]+)\/key$/))) {
      if (method === "PUT") return json(res, 200, (desk.setKey(hit[1], (await body(req)).key), { ok: true }));
      if (method === "DELETE") return json(res, 200, (desk.keys.remove(hit[1]), { ok: true }));
    }
    if ((hit = m(/^\/api\/providers\/([\w-]+)\/models$/)) && method === "POST") return json(res, 200, { models: await desk.fetchModels(hit[1]) });
    if (method === "POST" && path === "/api/threads") return json(res, 200, desk.createThread((await body(req)).panes));
    if ((hit = m(/^\/api\/threads\/(t_[0-9a-f]+)$/))) {
      if (method === "GET") return json(res, 200, desk.thread(hit[1]));
      if (method === "DELETE") return json(res, 200, (desk.removeThread(hit[1]), { ok: true }));
    }
    if ((hit = m(/^\/api\/threads\/(t_[0-9a-f]+)\/panes$/)) && method === "PUT") return json(res, 200, desk.setPanes(hit[1], (await body(req)).panes));
    if ((hit = m(/^\/api\/threads\/(t_[0-9a-f]+)\/stop$/)) && method === "POST") return json(res, 200, { stopped: desk.stop(hit[1], (await body(req)).pane || null) });
    if ((hit = m(/^\/api\/threads\/(t_[0-9a-f]+)\/run$/)) && method === "POST") {
      const input = await body(req);
      desk.thread(hit[1]);
      const only = typeof input.pane === "string" ? [input.pane] : null;
      if (desk.busy(hit[1], only)) throw new DeskError(only ? "This column is already replying." : "This thread is already replying.", 409);
      if (!String(input.prompt || "").trim()) throw new DeskError("Type something first.");
      const send = events(res);
      const gone = new AbortController();
      res.on("close", () => !res.writableEnded && gone.abort());
      try {
        await desk.run(hit[1], input.prompt, { skills: Array.isArray(input.skills) ? input.skills : undefined, panes: only, emit: send, signal: gone.signal });
      } catch (error) {
        send({ type: "failed", message: error instanceof DeskError ? error.message : "The run could not start." });
      }
      return res.end();
    }
    throw new DeskError("Not found.", 404);
  }

  const server = http.createServer(async (req, res) => {
    try {
      // Only answer when the browser really asked for this address. This is
      // what stops another website from reaching the desk by a renamed host.
      const host = req.headers.host || "";
      if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) {
        res.writeHead(403, HEADERS);
        return res.end("Forbidden");
      }
      const url = new URL(req.url, `http://${host}`);
      if (url.pathname.startsWith("/api/")) {
        const origin = req.headers.origin;
        if (origin && origin !== `http://${host}`) throw new DeskError("Forbidden.", 403);
        if (!same(req.headers["x-tandemdesk-token"], token)) throw new DeskError("Forbidden.", 403);
        return await api(req, res, url);
      }
      const file = FILES[url.pathname];
      if (!file || req.method !== "GET") {
        res.writeHead(404, HEADERS);
        return res.end("Not found");
      }
      let content = readFileSync(join(WEB, file[0]));
      if (file[0] === "index.html") content = content.toString("utf8").replace("__TOKEN__", token);
      res.writeHead(200, { ...HEADERS, "content-type": file[1] });
      res.end(content);
    } catch (error) {
      const known = error instanceof DeskError || error instanceof ProviderError;
      const status = error instanceof DeskError ? error.status : error instanceof ProviderError ? 502 : 500;
      if (!known) console.error(scrub(error?.stack || String(error)));
      if (res.headersSent) return res.end();
      json(res, status, { error: known ? error.message : "Something went wrong inside the desk.", hint: error?.hint || null });
    }
  });

  return {
    desk,
    token,
    server,
    listen(wanted = 0) {
      return new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(wanted, "127.0.0.1", () => {
          port = server.address().port;
          resolve({ port, url: `http://127.0.0.1:${port}/` });
        });
      });
    },
    close() {
      return new Promise((resolve) => {
        server.closeAllConnections?.();
        server.close(() => resolve());
      });
    },
  };
}
