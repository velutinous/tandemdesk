// The desk itself: saved providers, threads, and running one prompt across
// several panes at once.
import { settings as readSettings, DEFAULT_SETTINGS, id as makeId } from "./config.mjs";
import { PRESETS, Keys, normalise, run, models as listModels, ProviderError, scrub } from "./providers/index.mjs";
import { MODELS as DEMO_MODELS } from "./providers/demo.mjs";
import { Ledger, cost } from "./usage.mjs";
import { dayPace } from "./limits.mjs";
import { discover, compose } from "./skills.mjs";
import { themes } from "./themes.mjs";
import { existsSync, statSync } from "node:fs";

const DEMO = { id: "demo", name: "Demo (not an AI)", kind: "demo", models: DEMO_MODELS, builtin: true };
const MAX_PANES = 4;
const MAX_PROMPT = 400000;

export class DeskError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

export class Desk {
  constructor({ store, env = process.env, deps = {} }) {
    this.store = store;
    this.env = env;
    this.deps = deps;
    this.keys = new Keys(store, env);
    this.ledger = new Ledger(store);
    this.running = new Map();
    this.open = new Map();
    this.limits = new Map();
  }

  // ---- providers -------------------------------------------------------
  providers() {
    return [...this.store.read("providers.json", []), DEMO];
  }
  provider(pid) {
    const p = this.providers().find((x) => x.id === pid);
    if (!p) throw new DeskError("That provider no longer exists.", 404);
    return p;
  }
  saveProvider(input) {
    const list = this.store.read("providers.json", []);
    const clean = normalise(input);
    const at = list.findIndex((p) => p.id === input.id);
    if (at === -1) {
      clean.id = makeId("p_");
      list.push(clean);
    } else {
      clean.id = list[at].id;
      list[at] = clean;
    }
    this.store.write("providers.json", list);
    return clean;
  }
  removeProvider(pid) {
    const list = this.store.read("providers.json", []);
    this.store.write("providers.json", list.filter((p) => p.id !== pid));
    this.keys.remove(pid);
    this.limits.delete(pid);
  }
  setKey(pid, key) {
    const p = this.provider(pid);
    if (p.kind === "agent" || p.kind === "demo") throw new DeskError("This provider does not use a key.");
    const value = String(key || "").trim();
    if (value.length < 8 || /\s/.test(value)) throw new DeskError("That does not look like an API key.");
    this.keys.set(pid, value);
  }
  // Asks the service for its model list. This proves the address and the key
  // work without sending a prompt, so it costs nothing.
  async fetchModels(pid) {
    const p = this.provider(pid);
    const { key } = this.keys.get(p);
    const found = await listModels(p, key, this.deps);
    if (p.builtin) return found;
    const list = this.store.read("providers.json", []);
    const saved = list.find((x) => x.id === pid);
    if (saved) {
      const known = new Map((saved.models || []).map((m) => [m.id, m]));
      for (const m of found) {
        if (!known.has(m.id)) known.set(m.id, { id: m.id, context: m.context ?? null, priceIn: null, priceOut: null });
        else if (known.get(m.id).context == null && m.context != null) known.get(m.id).context = m.context;
      }
      saved.models = [...known.values()].slice(0, 500);
      this.store.write("providers.json", list);
    }
    return found;
  }

  // ---- settings and the picture the browser gets ------------------------
  settings() {
    return readSettings(this.store);
  }
  saveSettings(patch) {
    const next = { ...this.settings() };
    if ("theme" in patch) next.theme = String(patch.theme).slice(0, 80);
    if ("budgetDaily" in patch) next.budgetDaily = patch.budgetDaily === null || patch.budgetDaily === "" ? null : Math.max(0, Number(patch.budgetDaily) || 0) || null;
    if ("workdir" in patch) {
      const dir = patch.workdir ? String(patch.workdir) : null;
      if (dir && !(existsSync(dir) && statSync(dir).isDirectory())) throw new DeskError("That folder does not exist on this computer.");
      next.workdir = dir;
    }
    if ("panes" in patch) next.panes = this.cleanPanes(patch.panes);
    if ("skills" in patch) next.skills = Array.isArray(patch.skills) ? patch.skills.map(String).slice(0, 50) : [];
    this.store.write("settings.json", next);
    return next;
  }
  skills() {
    return discover({ store: this.store, workdir: this.settings().workdir, env: this.env });
  }
  state() {
    const s = this.settings();
    return {
      settings: { ...DEFAULT_SETTINGS, ...s },
      presets: PRESETS,
      providers: this.providers().map((p) => ({ ...p, key: p.kind === "agent" || p.kind === "demo" ? null : this.keys.status(p), limits: this.limits.get(p.id) || [] })),
      skills: this.skills().map(({ body, ...rest }) => ({ ...rest, size: body.length })),
      themes: themes(this.store),
      threads: this.threads(),
      today: this.today(),
    };
  }
  today() {
    const s = this.settings();
    return { ...this.ledger.today(), budget: s.budgetDaily, pace: dayPace() };
  }

  // ---- threads -----------------------------------------------------------
  threads() {
    return this.store
      .list("threads")
      .map((f) => this.store.read(`threads/${f}`, null))
      .filter(Boolean)
      .map((t) => ({ id: t.id, title: t.title, updatedAt: t.updatedAt, panes: t.panes.length }))
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }
  thread(tid) {
    if (!/^t_[0-9a-f]{12}$/.test(String(tid))) throw new DeskError("No such thread.", 404);
    // While a thread is replying, every caller shares one copy of it, so two
    // columns answering at once cannot overwrite each other's turns.
    const t = this.open.get(tid) || this.store.read(`threads/${tid}.json`, null);
    if (!t) throw new DeskError("No such thread.", 404);
    return t;
  }
  cleanPanes(panes) {
    if (!Array.isArray(panes) || !panes.length) throw new DeskError("Pick at least one model.");
    if (panes.length > MAX_PANES) throw new DeskError(`The desk shows up to ${MAX_PANES} models side by side.`);
    return panes.map((p) => {
      const provider = this.provider(p.provider);
      const model = String(p.model || "").slice(0, 200);
      if (!model) throw new DeskError(`Pick a model for ${provider.name}.`);
      return { provider: provider.id, model };
    });
  }
  createThread(panes) {
    const now = Date.now();
    const t = { id: makeId("t_"), title: "New thread", createdAt: now, updatedAt: now, panes: this.cleanPanes(panes).map((p) => ({ id: makeId("n_"), ...p, messages: [], session: null })) };
    this.saveThread(t);
    return t;
  }
  // Changes which models sit in a thread. A pane keeps its history only while
  // it keeps the same model.
  setPanes(tid, panes) {
    const t = this.thread(tid);
    if (this.running.has(tid)) throw new DeskError("Wait for the replies to finish, or stop them first.", 409);
    const clean = this.cleanPanes(panes);
    const old = [...t.panes];
    t.panes = clean.map((p) => {
      const at = old.findIndex((o) => o.provider === p.provider && o.model === p.model);
      if (at !== -1) return old.splice(at, 1)[0];
      return { id: makeId("n_"), ...p, messages: [], session: null };
    });
    this.saveThread(t);
    return t;
  }
  saveThread(t) {
    if (t.removed) return;
    t.updatedAt = Date.now();
    this.store.write(`threads/${t.id}.json`, t);
  }
  removeThread(tid) {
    this.thread(tid).removed = true; // a reply still winding down must not write it back
    this.stop(tid);
    this.store.remove(`threads/${tid}.json`);
  }

  // ---- running -----------------------------------------------------------
  stop(tid, paneId = null) {
    const controllers = this.running.get(tid);
    if (!controllers) return false;
    for (const [pid, c] of controllers) if (!paneId || pid === paneId) c.abort();
    return true;
  }

  // True when any of these panes (or, with none named, any pane) is replying.
  busy(tid, paneIds = null) {
    const controllers = this.running.get(tid);
    if (!controllers) return false;
    return paneIds ? paneIds.some((id) => controllers.has(id)) : controllers.size > 0;
  }

  // Sends one prompt to a thread: to the panes named in `panes`, or to all of
  // them at the same time when none are named. Panes that are not named are
  // left alone, and may be replying to something else meanwhile. `emit` gets
  // an event for each thing that happens; nothing is thrown for a single
  // pane's failure, so one broken model never stops the others.
  async run(tid, prompt, { skills: chosen, panes: only = null, emit = () => {}, signal } = {}) {
    const text = String(prompt || "").trim();
    if (!text) throw new DeskError("Type something first.");
    if (text.length > MAX_PROMPT) throw new DeskError("That prompt is too long.");
    const t = this.thread(tid);
    const targets = only ? t.panes.filter((p) => only.includes(p.id)) : t.panes;
    if (only && (!targets.length || targets.length !== new Set(only).size)) throw new DeskError("No such column in this thread.", 404);
    if (this.busy(tid, targets.map((p) => p.id))) throw new DeskError(only ? "This column is already replying." : "This thread is already replying.", 409);
    const settings = this.settings();
    const system = compose(this.skills(), chosen ?? settings.skills ?? []);
    if (t.title === "New thread") t.title = text.replace(/\s+/g, " ").slice(0, 60);
    if (!this.running.has(tid)) this.running.set(tid, new Map());
    const controllers = this.running.get(tid);
    this.open.set(tid, t);
    const mine = new Map(targets.map((p) => [p.id, new AbortController()]));
    for (const [id, c] of mine) controllers.set(id, c);
    const onAbort = () => mine.forEach((c) => c.abort());
    signal?.addEventListener("abort", onAbort, { once: true });
    if (signal?.aborted) onAbort();
    for (const pane of targets) pane.messages.push({ role: "user", content: text, at: Date.now() });
    this.saveThread(t);
    try {
      await Promise.all(targets.map((pane) => this.runPane(t, pane, system, settings, mine.get(pane.id).signal, emit)));
    } finally {
      for (const id of mine.keys()) controllers.delete(id);
      signal?.removeEventListener("abort", onAbort);
      this.saveThread(t);
      if (!controllers.size) {
        this.running.delete(tid);
        this.open.delete(tid);
      }
      emit({ type: "done", today: this.today() });
    }
    return t;
  }

  async runPane(t, pane, system, settings, signal, emit) {
    const started = Date.now();
    const reply = { role: "assistant", content: "", at: started, notes: [] };
    const send = (event) => emit({ pane: pane.id, ...event });
    let provider;
    let key = null;
    try {
      provider = this.provider(pane.provider);
      key = provider.kind === "agent" || provider.kind === "demo" ? null : this.keys.get(provider).key;
      const info = (provider.models || []).find((m) => m.id === pane.model) || {};
      send({ type: "start", context: info.context ?? null });
      // Only turns that got a proper answer are sent back as history.
      const history = [];
      const all = pane.messages;
      for (let i = 0; i < all.length - 1; i++) {
        if (all[i].role === "user" && all[i + 1]?.role === "assistant" && !all[i + 1].error && all[i + 1].content) history.push({ role: "user", content: all[i].content }, { role: "assistant", content: all[i + 1].content });
      }
      history.push({ role: "user", content: all.at(-1).content });
      const req = { model: pane.model, system, messages: history, key, signal, session: pane.session, workdir: settings.workdir };
      for await (const event of run(provider, req, this.deps)) {
        if (event.type === "text") {
          if (reply.firstMs == null) reply.firstMs = Date.now() - started;
          reply.content += event.text;
          send(event);
        } else if (event.type === "note") {
          reply.notes.push(event.text);
          send(event);
        } else if (event.type === "usage") {
          reply.usage = { input: event.input ?? null, output: event.output ?? null };
          if (event.cost != null) reply.usage.cost = event.cost;
        } else if (event.type === "limits") {
          this.limits.set(provider.id, event.bars);
          send(event);
        } else if (event.type === "session") {
          pane.session = event.id;
        } else if (event.type === "stop") {
          reply.stop = event.reason;
        }
      }
      if (reply.usage) {
        reply.usage.cost = cost(reply.usage, info.priceIn != null && info.priceOut != null ? { input: info.priceIn, output: info.priceOut } : null);
        reply.usage.context = info.context ?? null;
        this.ledger.add({ provider: provider.name, model: pane.model, input: reply.usage.input, output: reply.usage.output, cost: reply.usage.cost });
      }
    } catch (error) {
      if (error?.name === "AbortError" || signal.aborted) reply.stop = "stopped";
      else {
        const known = error instanceof ProviderError || error instanceof DeskError;
        reply.error = { message: scrub(known ? error.message : `Something went wrong: ${error?.message || error}`, key), hint: known ? error.hint || null : null };
        reply.stop = "error";
      }
    }
    reply.ms = Date.now() - started;
    if (!reply.notes.length) delete reply.notes;
    pane.messages.push(reply);
    send({ type: "end", reply });
  }
}
