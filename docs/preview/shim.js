// The browser-only preview. There is no server here, so this file stands in
// for it: it answers the page's requests itself with the demo model. Nothing
// leaves the page, nothing is saved, and no real AI is involved.
import { stream as demoStream } from "./demo.js";
import DATA from "./data.js";

const real = window.fetch.bind(window);
const settings = { theme: "silverline", budgetDaily: 5, workdir: null, panes: null, skills: [] };
// preview/?theme=slate opens the page in that theme, for links and screenshots.
const asked = new URLSearchParams(location.search).get("theme");
if (DATA.themes.some((t) => t.id === asked)) settings.theme = asked;
const threads = new Map();
const running = new Map();
const today = { replies: 0, input: 0, output: 0, cost: 0, unpriced: 0 };
const limits = [];
let seq = 0;
const id = (p) => `${p}${(++seq).toString(16).padStart(12, "0")}`;
const json = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } });
const refuse = (what) => json({ error: `This is a preview in your browser, so ${what}. Install tandemdesk to do that for real.`, hint: "npx github:velutinous/tandemdesk" }, 400);
const dayPace = () => (Date.now() - new Date().setHours(0, 0, 0, 0)) / 86400000;
const todayNow = () => ({ ...today, budget: settings.budgetDaily, pace: dayPace() });

function state() {
  return {
    settings,
    presets: DATA.presets,
    providers: [{ id: "demo", name: "Demo (not an AI)", kind: "demo", builtin: true, models: DATA.demoModels, key: null, limits }],
    skills: DATA.skills,
    themes: DATA.themes,
    threads: [...threads.values()].map((t) => ({ id: t.id, title: t.title, updatedAt: t.updatedAt, panes: t.panes.length })).sort((a, b) => b.updatedAt - a.updatedAt),
    today: todayNow(),
  };
}

function events(start) {
  const enc = new TextEncoder();
  let closed = false;
  const body = new ReadableStream({
    start(controller) {
      const send = (value) => !closed && controller.enqueue(enc.encode(`data: ${JSON.stringify(value)}\n\n`));
      const close = () => {
        if (!closed) controller.close();
        closed = true;
      };
      start(send, close);
    },
    cancel() {
      closed = true;
    },
  });
  return new Response(body, { headers: { "content-type": "text/event-stream" } });
}

async function runPane(thread, pane, send, signal) {
  const started = Date.now();
  const reply = { role: "assistant", content: "", at: started };
  const info = DATA.demoModels.find((m) => m.id === pane.model) || {};
  send({ pane: pane.id, type: "start", context: info.context ?? null });
  try {
    const messages = pane.messages.map((m) => ({ role: m.role, content: m.content }));
    for await (const e of demoStream({}, { model: pane.model, messages, signal })) {
      if (e.type === "text") {
        reply.firstMs ??= Date.now() - started;
        reply.content += e.text;
        send({ pane: pane.id, ...e });
      } else if (e.type === "usage") reply.usage = { input: e.input, output: e.output, cost: null, context: info.context ?? null };
      else if (e.type === "limits") {
        limits.splice(0, limits.length, ...e.bars);
        send({ pane: pane.id, ...e });
      } else if (e.type === "stop") reply.stop = e.reason;
    }
    today.replies += 1;
    today.unpriced += 1;
    today.input += reply.usage?.input || 0;
    today.output += reply.usage?.output || 0;
  } catch {
    reply.stop = "stopped";
  }
  reply.ms = Date.now() - started;
  pane.messages.push(reply);
  send({ pane: pane.id, type: "end", reply });
}

// Made-up readings: a web page cannot see how busy your computer is.
function sampleGauges() {
  const t = Date.now() / 1000;
  const busy = running.size ? 0.25 : 0;
  return {
    at: Date.now(),
    cpu: { share: 0.12 + busy + 0.06 * Math.sin(t / 3) + 0.03 * Math.sin(t / 0.9), cores: 8, load: 1 },
    memory: { total: 16e9, used: 16e9 * (0.52 + 0.02 * Math.sin(t / 11)), share: 0.52 + 0.02 * Math.sin(t / 11) },
    disk: { total: 512e9, used: 512e9 * 0.61, share: 0.61 },
    today: todayNow(),
  };
}

async function api(path, method, body) {
  let m;
  if (path === "state") return json(state());
  if (path === "gauges") {
    return events((send) => {
      send(sampleGauges());
      setInterval(() => send(sampleGauges()), 1500);
    });
  }
  if (path === "settings" && method === "PUT") {
    for (const key of ["theme", "panes", "skills"]) if (key in body) settings[key] = body[key];
    if ("budgetDaily" in body) settings.budgetDaily = body.budgetDaily === null || body.budgetDaily === "" ? null : Math.max(0, Number(body.budgetDaily) || 0) || null;
    if ("workdir" in body && body.workdir) return refuse("it cannot reach folders on your computer");
    return json(settings);
  }
  if (path.startsWith("providers")) return refuse("it cannot connect to a real model");
  if (path === "threads" && method === "POST") {
    const t = { id: id("t_"), title: "New thread", updatedAt: Date.now(), panes: body.panes.map((p) => ({ id: id("n_"), provider: "demo", model: p.model, messages: [], session: null })) };
    threads.set(t.id, t);
    return json(t);
  }
  if ((m = /^threads\/(t_[0-9a-f]+)$/.exec(path))) {
    const t = threads.get(m[1]);
    if (!t) return json({ error: "No such thread." }, 404);
    if (method === "DELETE") threads.delete(t.id);
    return json(method === "DELETE" ? { ok: true } : t);
  }
  if ((m = /^threads\/(t_[0-9a-f]+)\/panes$/.exec(path))) {
    const t = threads.get(m[1]);
    const old = [...t.panes];
    t.panes = body.panes.map((p) => {
      const at = old.findIndex((o) => o.model === p.model);
      return at !== -1 ? old.splice(at, 1)[0] : { id: id("n_"), provider: "demo", model: p.model, messages: [], session: null };
    });
    return json(t);
  }
  if ((m = /^threads\/(t_[0-9a-f]+)\/stop$/.exec(path))) {
    for (const [key, stopper] of running) if (key.startsWith(`${m[1]}/`) && (!body.pane || key === `${m[1]}/${body.pane}`)) stopper.abort();
    return json({ stopped: true });
  }
  if ((m = /^threads\/(t_[0-9a-f]+)\/run$/.exec(path))) {
    const t = threads.get(m[1]);
    const text = String(body.prompt || "").trim();
    const targets = body.pane ? t.panes.filter((p) => p.id === body.pane) : t.panes;
    if (!targets.length || targets.some((p) => running.has(`${t.id}/${p.id}`))) return json({ error: "This column is already replying." }, 409);
    if (t.title === "New thread") t.title = text.replace(/\s+/g, " ").slice(0, 60);
    t.updatedAt = Date.now();
    for (const pane of targets) {
      running.set(`${t.id}/${pane.id}`, new AbortController());
      pane.messages.push({ role: "user", content: text });
    }
    return events(async (send, close) => {
      await Promise.all(targets.map((pane) => runPane(t, pane, send, running.get(`${t.id}/${pane.id}`).signal).finally(() => running.delete(`${t.id}/${pane.id}`))));
      send({ type: "done", today: todayNow() });
      close();
    });
  }
  return json({ error: "Not found." }, 404);
}

window.fetch = (input, init = {}) => {
  const url = new URL(typeof input === "string" ? input : input.url, location.href);
  const at = url.pathname.lastIndexOf("/api/");
  if (at === -1) return real(input, init);
  return api(url.pathname.slice(at + 5), (init.method || "GET").toUpperCase(), init.body ? JSON.parse(init.body) : {});
};

const banner = document.createElement("p");
banner.className = "preview-banner";
banner.append("Preview in your browser. The models send canned text and the computer gauges are sample readings. ");
const link = document.createElement("a");
link.href = "https://github.com/velutinous/tandemdesk#try-it-in-a-minute";
link.textContent = "Install tandemdesk to use real models.";
banner.append(link);
document.body.prepend(banner);
