import { render } from "./render.js";
import { draw } from "./art.js";

const TOKEN = document.querySelector('meta[name="tandemdesk-token"]').content;
const $ = (id) => document.getElementById(id);

const ui = {
  data: null, // what the server knows: providers, skills, themes, threads
  thread: null, // the open thread, or null for a fresh one
  draft: [], // panes chosen before the first message
  busy: new Set(), // ids of the columns that are replying
  live: new Map(), // pane id -> { text, node, notes } while a reply streams
  skills: [],
};

// ---- small helpers ---------------------------------------------------------
function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value == null || value === false) continue;
    if (key === "class") node.className = value;
    else if (key === "text") node.textContent = value;
    else if (key.startsWith("on")) node.addEventListener(key.slice(2), value);
    else if (key === "dataset") Object.assign(node.dataset, value);
    else if (key in node && key !== "list") node[key] = value;
    else node.setAttribute(key, value === true ? "" : value);
  }
  node.append(...children.flat().filter((c) => c != null && c !== false));
  return node;
}

async function api(path, { method = "GET", body } = {}) {
  const res = await fetch(path, {
    method,
    headers: { "x-tandemdesk-token": TOKEN, ...(body ? { "content-type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(json.error || "The desk could not do that."), { hint: json.hint });
  return json;
}

let toastTimer;
function toast(message) {
  const t = $("toast");
  t.textContent = message;
  t.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove("show"), 4200);
}

const fmt = {
  tokens: (n) => (n == null ? "–" : n >= 1e6 ? `${(n / 1e6).toFixed(2)}M` : n >= 10000 ? `${Math.round(n / 1000)}k` : n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n)),
  bytes: (n) => (n >= 1e12 ? `${(n / 1e12).toFixed(1)} TB` : n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : `${Math.round(n / 1e6)} MB`),
  money: (n) => (n == null ? null : n === 0 ? "$0.00" : n < 0.01 ? `$${n.toFixed(4)}` : `$${n.toFixed(2)}`),
  time: (ms) => (ms == null ? "–" : ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`),
  pct: (share) => `${Math.round(share * 100)}%`,
  until: (at) => {
    const s = Math.max(0, Math.round((at - Date.now()) / 1000));
    return s < 90 ? `${s} s` : s < 5400 ? `${Math.round(s / 60)} min` : `${Math.round(s / 3600)} h`;
  },
};
const level = (share) => (share >= 1 ? "over" : share >= 0.8 ? "close" : "fine");
const levelWord = { fine: "", close: "close to the limit", over: "at the limit" };

// ---- theme -------------------------------------------------------------------
function applyTheme() {
  const theme = ui.data.themes.find((t) => t.id === ui.data.settings.theme) || ui.data.themes[0];
  const root = document.documentElement;
  const names = { accentText: "accent-text" };
  for (const [key, value] of Object.entries(theme.colors)) root.style.setProperty(`--${names[key] || key}`, value);
  root.dataset.appearance = theme.appearance;
  draw($("art"), { stroke: theme.colors.fill, show: theme.art === "contours" });
}

// ---- panes -------------------------------------------------------------------
const provider = (id) => ui.data.providers.find((p) => p.id === id);
const panes = () => (ui.thread ? ui.thread.panes : ui.draft);

function firstChoice() {
  for (const p of ui.data.providers) if (!p.builtin && p.models?.length) return { provider: p.id, model: p.models[0].id };
  return { provider: "demo", model: "demo-quick" };
}

function defaultPanes() {
  const saved = (ui.data.settings.panes || []).filter((p) => provider(p.provider));
  if (saved.length) return saved;
  const real = ui.data.providers.filter((p) => !p.builtin && p.models?.length);
  if (real.length) return real.slice(0, 2).map((p) => ({ provider: p.id, model: p.models[0].id }));
  return [{ provider: "demo", model: "demo-quick" }, { provider: "demo", model: "demo-careful" }];
}

async function changePanes(next) {
  if (ui.busy.size) return toast("Wait for the replies to finish, or stop them first.");
  try {
    if (ui.thread) ui.thread = await api(`api/threads/${ui.thread.id}/panes`, { method: "PUT", body: { panes: next } });
    else {
      ui.draft = next;
      ui.data.settings = await api("api/settings", { method: "PUT", body: { panes: next } });
    }
    drawPanes();
  } catch (error) {
    toast(error.message);
    drawPanes();
  }
}

// A menu, not a native <select>, so the models of every service show grouped
// under the service's name and the list looks the same in every browser.
function modelSelect(pane, index) {
  const host = el("div", { class: "model-pick" });
  const menuId = `model-menu-${index}`;
  const current = ui.data.providers.find((p) => p.id === pane.provider);
  const listed = current && (current.kind === "agent" && !current.models?.length ? pane.model === "default" : current.models?.some((m) => m.id === pane.model));
  const label = !listed ? `${pane.model} (no longer listed)` : pane.model === "default" ? `${current.name} (its own default)` : pane.model;
  const button = el("button", { class: "model-button", type: "button", "aria-haspopup": "menu", "aria-expanded": "false", "aria-controls": menuId, "aria-label": `Model for column ${index + 1}: ${label}` }, el("span", { class: "model-name", text: label }), listed && ui.data.providers.length > 1 ? el("small", { text: current.name }) : null);
  const menu = el("div", { class: "model-menu glass", id: menuId, role: "menu", hidden: true });
  const close = (focus) => {
    menu.hidden = true;
    button.setAttribute("aria-expanded", "false");
    if (focus) button.focus();
  };
  for (const p of ui.data.providers) {
    const list = p.kind === "agent" && !p.models?.length ? [{ id: "default" }] : p.models || [];
    menu.append(el("p", { class: "model-group", text: p.name }));
    if (!list.length) menu.append(el("p", { class: "meta", text: "No models yet. Open Models to fetch them." }));
    for (const m of list) {
      const chosen = pane.provider === p.id && pane.model === m.id;
      menu.append(el("button", { type: "button", role: "menuitemradio", "aria-checked": String(chosen), text: m.id === "default" ? `${p.name} (its own default)` : m.id, onclick: () => {
        close(true);
        if (chosen) return;
        const next = panes().map((q) => ({ provider: q.provider, model: q.model }));
        next[index] = { provider: p.id, model: m.id };
        changePanes(next);
      } }));
    }
  }
  button.addEventListener("click", () => {
    const open = menu.hidden;
    for (const other of document.querySelectorAll(".model-menu:not([hidden])")) other.hidden = true;
    for (const other of document.querySelectorAll(".model-button[aria-expanded=true]")) other.setAttribute("aria-expanded", "false");
    menu.hidden = !open;
    button.setAttribute("aria-expanded", String(open));
    if (open) (menu.querySelector("[aria-checked=true]") || menu.querySelector("button"))?.focus();
  });
  host.addEventListener("keydown", (e) => {
    if (menu.hidden) return;
    const items = [...menu.querySelectorAll("button")];
    const at = items.indexOf(document.activeElement);
    if (e.key === "Escape") { e.stopPropagation(); close(true); }
    else if (e.key === "ArrowDown") { e.preventDefault(); items[(at + 1) % items.length]?.focus(); }
    else if (e.key === "ArrowUp") { e.preventDefault(); items[(at - 1 + items.length) % items.length]?.focus(); }
    else if (e.key === "Home") { e.preventDefault(); items[0]?.focus(); }
    else if (e.key === "End") { e.preventDefault(); items.at(-1)?.focus(); }
  });
  host.append(button, menu);
  return host;
}

function replyNode(message, { live = false } = {}) {
  const wrap = el("div", { class: "turn reply" });
  for (const note of message.notes || []) wrap.append(el("p", { class: "note", text: note }));
  const body = el("div", { class: live ? "writing" : "" });
  if (message.content) render(body, message.content);
  wrap.append(body);
  if (message.error) {
    wrap.append(el("div", { class: "problem", role: "alert" }, el("strong", { text: message.error.message }), message.error.hint ? el("p", { text: message.error.hint }) : null));
  } else if (message.stop === "stopped") wrap.append(el("p", { class: "note", text: "Stopped before it finished." }));
  else if (message.stop === "length") wrap.append(el("p", { class: "note", text: "Cut off: the reply reached the model's length limit." }));
  else if (message.stop === "refused") wrap.append(el("p", { class: "note", text: "The model declined to answer this." }));
  else if (message.stop && !["end", "error"].includes(message.stop) && !live) wrap.append(el("p", { class: "note", text: `Ended early (${message.stop}).` }));
  if (!live && message.content) {
    wrap.append(
      el("div", { class: "reply-tools" }, el("button", { class: "btn quiet", type: "button", text: "Copy", onclick: (e) => navigator.clipboard?.writeText(message.content).then(() => ((e.target.textContent = "Copied"), setTimeout(() => (e.target.textContent = "Copy"), 1500)), () => toast("Copying is not allowed in this browser.")) })),
    );
  }
  return { wrap, body };
}

function footText(pane) {
  const last = [...(pane.messages || [])].reverse().find((m) => m.role === "assistant");
  const foot = el("div", { class: "pane-foot" });
  if (!last) return foot;
  const add = (label, value) => value != null && foot.append(el("span", {}, `${label} `, el("b", { text: value })));
  add("Took", fmt.time(last.ms));
  if (last.firstMs != null) add("First word", fmt.time(last.firstMs));
  if (last.usage) {
    add("In", fmt.tokens(last.usage.input));
    add("Out", fmt.tokens(last.usage.output));
    add("Cost", last.usage.cost == null ? "no price set" : fmt.money(last.usage.cost));
  }
  return foot;
}

const STARTERS = ["Explain what a race condition is, with one short example.", "Write a function that removes duplicate lines from a file, and say what it does with blank lines.", "Give me three names for a tool that compares AI models, with a one-line reason for each."];

function drawPanes() {
  const host = $("panes");
  host.replaceChildren();
  const list = panes();
  list.forEach((pane, index) => {
    const body = el("div", { class: "pane-body", tabIndex: 0, "aria-label": `Replies from ${pane.model}` });
    const messages = pane.messages || [];
    if (!messages.length) {
      body.append(
        el(
          "div",
          { class: "welcome" },
          el("h2", { text: index === 0 ? "One column, one model" : provider(pane.provider)?.name || "Model" }),
          el("p", { text: index === 0 ? "Each column has its own prompt box and keeps its own conversation. The bar at the bottom is there for when you want every column to answer the same prompt." : "Ask this model on its own in the box below." }),
          index === 0 ? el("div", { class: "starters" }, STARTERS.map((s) => el("button", { class: "btn", type: "button", text: s, onclick: () => { const box = document.querySelector(".pane-ask textarea"); box.value = s; box.focus(); } }))) : null,
          pane.provider === "demo" && index === 0 ? el("p", { text: "You are on the demo model, which is not an AI. Open Models to add a real one." }) : null,
        ),
      );
    }
    for (const m of messages) {
      if (m.role === "user") body.append(el("div", { class: "turn user", text: m.content }));
      else body.append(replyNode(m).wrap);
    }
    const section = el(
      "article",
      { class: "pane glass", dataset: { pane: pane.id || `draft-${index}` } },
      el("div", { class: "pane-head" }, modelSelect(pane, index), list.length > 1 ? el("button", { class: "btn quiet", type: "button", text: "Remove", "aria-label": `Remove column ${index + 1}`, onclick: () => changePanes(list.filter((_, i) => i !== index).map((p) => ({ provider: p.provider, model: p.model }))) }) : null),
      body,
      footText(pane),
      askBox(pane, index),
    );
    host.append(section);
    body.scrollTop = body.scrollHeight;
  });
  $("add-pane").disabled = list.length >= 4;
  $("thread-title").textContent = ui.thread?.title || "New thread";
  document.title = ui.thread ? `${ui.thread.title} · tandemdesk` : "tandemdesk";
  drawContext();
  syncBusy();
}

// The prompt box at the foot of a column. What is typed here goes to this
// column's model only.
function askBox(pane, index) {
  const name = pane.model === "default" ? provider(pane.provider)?.name || "this agent" : pane.model;
  const box = el("textarea", { rows: 1, placeholder: `Ask ${name}`, "aria-label": `Prompt for column ${index + 1}, ${name} only`, autocomplete: "off" });
  const grow = () => { box.style.height = "auto"; box.style.height = `${Math.min(box.scrollHeight, 160)}px`; };
  const form = el("form", { class: "pane-ask" }, box, el("button", { class: "btn stop", type: "button", text: "Stop", hidden: true, onclick: () => ui.thread && api(`api/threads/${ui.thread.id}/stop`, { method: "POST", body: { pane: pane.id } }).catch(() => {}) }), el("button", { class: "btn primary send", type: "submit", text: "Send" }));
  box.addEventListener("input", grow);
  box.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); form.requestSubmit(); }
  });
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const text = box.value.trim();
    if (!text || (pane.id && ui.busy.has(pane.id))) return;
    box.value = "";
    grow();
    send(text, index);
  });
  return form;
}

// ---- threads -------------------------------------------------------------------
function drawThreads() {
  const list = $("threads");
  list.replaceChildren();
  if (!ui.data.threads.length) return list.append(el("li", { class: "empty", text: "Your threads will be listed here." }));
  for (const t of ui.data.threads) {
    list.append(
      el(
        "li",
        { "aria-current": ui.thread?.id === t.id ? "true" : null },
        el("button", { class: "open", type: "button", text: t.title, title: t.title, onclick: () => openThread(t.id) }),
        el("button", { class: "remove", type: "button", text: "Delete", "aria-label": `Delete thread: ${t.title}`, onclick: () => removeThread(t) }),
      ),
    );
  }
}

async function openThread(id) {
  if (ui.busy.size) return toast("Wait for the replies to finish, or stop them first.");
  try {
    ui.thread = await api(`api/threads/${id}`);
    closeDrawers();
    drawThreads();
    drawPanes();
  } catch (error) {
    toast(error.message);
  }
}

function newThread() {
  if (ui.busy.size) return toast("Wait for the replies to finish, or stop them first.");
  ui.thread = null;
  ui.draft = defaultPanes();
  closeDrawers();
  drawThreads();
  drawPanes();
  document.querySelector(".pane-ask textarea")?.focus();
}

async function removeThread(t) {
  if (ui.busy.size && ui.thread?.id === t.id) return toast("Stop the replies first.");
  if (!confirm(`Delete "${t.title}"? This cannot be undone.`)) return;
  try {
    await api(`api/threads/${t.id}`, { method: "DELETE" });
    ui.data.threads = ui.data.threads.filter((x) => x.id !== t.id);
    if (ui.thread?.id === t.id) newThread();
    else drawThreads();
  } catch (error) {
    toast(error.message);
  }
}

// ---- sending -------------------------------------------------------------------
// Shows, column by column, whether Send or Stop applies.
function syncBusy() {
  const any = ui.busy.size > 0;
  for (const section of document.querySelectorAll("#panes .pane")) {
    const on = ui.busy.has(section.dataset.pane);
    section.querySelector(".pane-ask .send").disabled = on;
    section.querySelector(".pane-ask .stop").hidden = !on;
  }
  $("send").disabled = any;
  $("stop").hidden = !any;
  $("composer-hint").textContent = any ? "Replying…" : "Enter to send, Shift+Enter for a new line";
}

let paintQueued = false;
function paintLive() {
  if (paintQueued) return;
  paintQueued = true;
  setTimeout(() => {
    paintQueued = false;
    for (const live of ui.live.values()) {
      if (!live.dirty) continue;
      live.dirty = false;
      const box = live.node.closest(".pane-body");
      const pinned = box.scrollHeight - box.scrollTop - box.clientHeight < 60;
      render(live.node, live.text);
      if (pinned) box.scrollTop = box.scrollHeight;
    }
  }, 70);
}

function onEvent(event) {
  if (event.type === "failed") return toast(event.message);
  if (event.type === "done") return void (ui.today = event.today, drawToday());
  const pane = ui.thread.panes.find((p) => p.id === event.pane);
  const live = ui.live.get(event.pane);
  if (!pane || !live) return;
  if (event.type === "text") {
    live.text += event.text;
    live.dirty = true;
    paintLive();
  } else if (event.type === "note") {
    live.wrap.insertBefore(el("p", { class: "note", text: event.text }), live.node);
  } else if (event.type === "limits") {
    const p = provider(pane.provider);
    if (p) p.limits = event.bars;
    drawLimits();
  } else if (event.type === "end") {
    pane.messages.push(event.reply);
    const fresh = replyNode(event.reply);
    live.wrap.replaceWith(fresh.wrap);
    ui.live.delete(event.pane);
    const section = document.querySelector(`[data-pane="${event.pane}"]`);
    section.querySelector(".pane-foot").replaceWith(footText(pane));
    drawContext();
  }
}

// Sends a prompt to one column (by its place on the desk), or to every column
// when no place is given.
async function send(text, index = null) {
  let targets = [];
  let lost = false;
  try {
    // Two columns sent at nearly the same moment must end up in one thread.
    if (!ui.thread) {
      ui.creating ||= api("api/threads", { method: "POST", body: { panes: ui.draft } }).then((t) => {
        // Keep what is already typed in the other columns across the redraw.
        const typed = [...document.querySelectorAll(".pane-ask textarea")].map((box) => box.value);
        ui.thread = t;
        drawPanes();
        document.querySelectorAll(".pane-ask textarea").forEach((box, i) => (box.value = typed[i] || ""));
      }).finally(() => (ui.creating = null));
      await ui.creating;
    }
    targets = index == null ? [...ui.thread.panes] : [ui.thread.panes[index]].filter(Boolean);
    if (!targets.length || targets.some((p) => ui.busy.has(p.id))) return toast(index == null ? "Wait for the replies to finish, or stop them first." : "This column is still replying.");
    for (const pane of targets) {
      ui.busy.add(pane.id);
      pane.messages.push({ role: "user", content: text });
      const body = document.querySelector(`[data-pane="${pane.id}"] .pane-body`);
      body.querySelector(".welcome")?.remove();
      body.append(el("div", { class: "turn user", text }));
      const node = replyNode({ content: "" }, { live: true });
      body.append(node.wrap);
      body.scrollTop = body.scrollHeight;
      ui.live.set(pane.id, { text: "", node: node.body, wrap: node.wrap, dirty: false });
    }
    syncBusy();
    if (ui.thread.title === "New thread") ui.thread.title = text.replace(/\s+/g, " ").slice(0, 60);
    $("thread-title").textContent = ui.thread.title;
    const res = await fetch(`api/threads/${ui.thread.id}/run`, { method: "POST", headers: { "x-tandemdesk-token": TOKEN, "content-type": "application/json" }, body: JSON.stringify({ prompt: text, skills: ui.skills, pane: index == null ? undefined : targets[0].id }) });
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || "The desk could not start that.");
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let cut;
      while ((cut = buffer.indexOf("\n\n")) !== -1) {
        const block = buffer.slice(0, cut);
        buffer = buffer.slice(cut + 2);
        if (block.startsWith("data: ")) onEvent(JSON.parse(block.slice(6)));
      }
    }
  } catch (error) {
    toast(error.message);
  } finally {
    // A column of this prompt that is still marked as writing lost its connection.
    for (const pane of targets) {
      if (ui.live.delete(pane.id)) lost = true;
      ui.busy.delete(pane.id);
    }
    if (lost && ui.thread && !ui.busy.size) {
      try {
        ui.thread = await api(`api/threads/${ui.thread.id}`);
      } catch {}
      drawPanes();
    }
    syncBusy();
    try {
      ui.data.threads = (await api("api/state")).threads;
    } catch {}
    drawThreads();
  }
}

// ---- gauges -------------------------------------------------------------------
const RING = { r: 30, arc: 0.75 };
function ring(name) {
  const ns = "http://www.w3.org/2000/svg";
  const c = 2 * Math.PI * RING.r;
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 80 80");
  svg.setAttribute("role", "img");
  const circle = (cls) => {
    const node = document.createElementNS(ns, "circle");
    node.setAttribute("class", cls);
    node.setAttribute("cx", "40");
    node.setAttribute("cy", "40");
    node.setAttribute("r", String(RING.r));
    node.setAttribute("fill", "none");
    node.setAttribute("stroke-width", "5");
    node.setAttribute("stroke-linecap", "round");
    node.setAttribute("stroke-dasharray", `${c * RING.arc} ${c}`);
    node.setAttribute("transform", "rotate(135 40 40)");
    return node;
  };
  const track = circle("track");
  const value = circle("value");
  svg.append(track, value);
  for (let i = 0; i <= 4; i++) {
    const angle = ((135 + i * 67.5) * Math.PI) / 180;
    const line = document.createElementNS(ns, "line");
    line.setAttribute("class", "tick");
    line.setAttribute("x1", (40 + 35.5 * Math.cos(angle)).toFixed(2));
    line.setAttribute("y1", (40 + 35.5 * Math.sin(angle)).toFixed(2));
    line.setAttribute("x2", (40 + 38.5 * Math.cos(angle)).toFixed(2));
    line.setAttribute("y2", (40 + 38.5 * Math.sin(angle)).toFixed(2));
    line.setAttribute("stroke-width", i % 2 ? "1" : "1.5");
    svg.append(line);
  }
  const text = document.createElementNS(ns, "text");
  text.setAttribute("x", "40");
  text.setAttribute("y", "45");
  text.setAttribute("text-anchor", "middle");
  svg.append(text);
  const detail = el("div", { class: "detail" });
  const wrap = el("div", { class: "ring" }, svg, el("div", { class: "name", text: name }), detail);
  return {
    wrap,
    set(share, info) {
      const s = Math.min(1, Math.max(0, share));
      value.style.strokeDashoffset = String(c * RING.arc * (1 - s));
      text.textContent = fmt.pct(s);
      wrap.dataset.level = level(s);
      detail.textContent = info;
      svg.setAttribute("aria-label", `${name} ${fmt.pct(s)}${info ? `, ${info}` : ""}`);
    },
  };
}

const rings = {};
function setupRings() {
  for (const [key, name] of [["cpu", "Processor"], ["memory", "Memory"], ["disk", "Disk"]]) {
    rings[key] = ring(name);
    rings[key].set(0, "");
    $("rings").append(rings[key].wrap);
  }
}

function meter({ label, right, share, note, pace, ticked }) {
  const lv = share == null ? "fine" : level(share);
  const bar = el("div", { class: `bar${ticked ? " ticked" : ""}`, dataset: { level: lv }, role: "meter", "aria-label": label, "aria-valuemin": "0", "aria-valuemax": "100", "aria-valuenow": String(Math.round((share || 0) * 100)) });
  const fill = el("i");
  fill.style.width = `${Math.min(100, (share || 0) * 100)}%`;
  bar.append(fill);
  if (pace != null) {
    const mark = el("span", { class: "pace", title: "Where an even pace would be by now" });
    mark.style.left = `calc(${Math.min(100, pace * 100)}% - 1px)`;
    bar.append(mark);
  }
  const words = [note, levelWord[lv]].filter(Boolean).join(" · ");
  return el("div", { class: "meter" }, el("div", { class: "meter-top" }, el("span", { text: label }), el("span", { text: right })), bar, words ? el("small", { text: words }) : null);
}

function drawContext() {
  const host = $("context");
  host.replaceChildren();
  let any = false;
  for (const pane of panes()) {
    const last = [...(pane.messages || [])].reverse().find((m) => m.role === "assistant" && m.usage);
    if (!last) continue;
    any = true;
    const used = (last.usage.input || 0) + (last.usage.output || 0);
    const size = last.usage.context ?? provider(pane.provider)?.models?.find((m) => m.id === pane.model)?.context ?? null;
    host.append(meter({ label: pane.model, right: size ? `${fmt.tokens(used)} of ${fmt.tokens(size)}` : `${fmt.tokens(used)} tokens`, share: size ? used / size : null, ticked: Boolean(size), note: size ? null : "Set this model's context size in Models to see how full it is." }));
  }
  if (!any) host.append(el("p", { class: "quiet-note", text: "Shows how full each model's memory is once it has replied." }));
}

function drawLimits() {
  const host = $("limits");
  host.replaceChildren();
  let any = false;
  for (const p of ui.data.providers) {
    for (const bar of p.limits || []) {
      any = true;
      host.append(meter({ label: `${p.name}: ${bar.label.toLowerCase()}`, right: `${fmt.tokens(bar.limit - bar.remaining)} of ${fmt.tokens(bar.limit)}`, share: bar.used, note: bar.resetAt ? `Resets in ${fmt.until(bar.resetAt)}` : null }));
    }
  }
  if (!any) host.append(el("p", { class: "quiet-note", text: "Appears when a service reports its rate limits with a reply." }));
}

function drawToday() {
  const host = $("today");
  const t = ui.today || ui.data.today;
  host.replaceChildren();
  if (t.budget) {
    host.append(meter({ label: "Spend against your daily budget", right: `${fmt.money(t.cost)} of ${fmt.money(t.budget)}`, share: t.cost / t.budget, pace: t.pace, note: t.cost / t.budget > t.pace + 0.05 ? "Ahead of an even pace for the day" : "The marker shows an even pace for the day" }));
  }
  const counts = `${t.replies} ${t.replies === 1 ? "reply" : "replies"}, ${fmt.tokens(t.input)} in, ${fmt.tokens(t.output)} out`;
  const allUnpriced = t.replies > 0 && t.unpriced === t.replies;
  host.append(el("p", { class: "quiet-note", text: t.budget || !t.replies || allUnpriced ? counts : `${counts}, ${fmt.money(t.cost)}` }));
  if (allUnpriced) host.append(el("p", { class: "quiet-note", text: "Cost is not shown because no prices are set. Add them under Models." }));
  else if (t.unpriced) host.append(el("p", { class: "quiet-note", text: `${t.unpriced} of them had no price set, so the real cost is higher.` }));
}

async function watchGauges() {
  for (;;) {
    try {
      const res = await fetch("api/gauges", { headers: { "x-tandemdesk-token": TOKEN } });
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let cut;
        while ((cut = buffer.indexOf("\n\n")) !== -1) {
          const block = buffer.slice(0, cut);
          buffer = buffer.slice(cut + 2);
          if (!block.startsWith("data: ")) continue;
          const g = JSON.parse(block.slice(6));
          rings.cpu.set(g.cpu.share, `${g.cpu.cores} cores`);
          rings.memory.set(g.memory.share, `${fmt.bytes(g.memory.used)} of ${fmt.bytes(g.memory.total)}`);
          if (g.disk) rings.disk.set(g.disk.share, `${fmt.bytes(g.disk.total - g.disk.used)} free`);
          if (!ui.busy.size) {
            ui.today = g.today;
            drawToday();
          }
        }
      }
    } catch {}
    await new Promise((r) => setTimeout(r, 3000));
  }
}

// ---- skills -------------------------------------------------------------------
function drawSkills() {
  const pop = $("skills-pop");
  pop.replaceChildren();
  const known = new Set(ui.data.skills.map((s) => s.id));
  ui.skills = ui.skills.filter((id) => known.has(id));
  $("skills-button").textContent = ui.skills.length ? `Skills (${ui.skills.length})` : "Skills";
  if (!ui.data.skills.length) return pop.append(el("p", { class: "quiet-note", text: "No skills found. Put a folder with a SKILL.md in the skills folder of your tandemdesk settings." }));
  pop.append(el("p", { class: "quiet-note", text: "A skill is a set of instructions. Switched-on skills are given to every model with your prompt." }));
  for (const s of ui.data.skills) {
    const box = el("input", { type: "checkbox", checked: ui.skills.includes(s.id) });
    box.addEventListener("change", async () => {
      ui.skills = box.checked ? [...ui.skills, s.id] : ui.skills.filter((x) => x !== s.id);
      $("skills-button").textContent = ui.skills.length ? `Skills (${ui.skills.length})` : "Skills";
      try {
        await api("api/settings", { method: "PUT", body: { skills: ui.skills } });
      } catch {}
    });
    pop.append(el("label", {}, box, el("span", {}, s.name, " ", el("span", { class: "where", text: `from ${s.source}` })), el("small", { text: s.description || "No description." })));
  }
}

// ---- models dialog -------------------------------------------------------------
async function refresh() {
  const today = ui.today;
  ui.data = await api("api/state");
  ui.today = today || ui.data.today;
}

function field(label, input, help) {
  return el("label", { class: "field" }, el("span", { text: label }), input, help ? el("small", { text: help }) : null);
}

function modelRows(models) {
  const tbody = el("tbody");
  const addRow = (m = {}) => {
    const input = (value, placeholder, label, type = "text") => el("input", { value: value ?? "", placeholder, "aria-label": label, type, ...(type === "number" ? { min: "0", step: "any" } : {}) });
    const tr = el("tr", {}, el("td", {}, input(m.id, "model name", "Model name")), el("td", {}, input(m.context, "e.g. 200000", "Context size in tokens", "number")), el("td", {}, input(m.priceIn, "–", "Price per million input tokens, in dollars", "number")), el("td", {}, input(m.priceOut, "–", "Price per million output tokens, in dollars", "number")), el("td", {}, el("button", { class: "btn quiet", type: "button", text: "Remove", onclick: () => tr.remove() })));
    tbody.append(tr);
  };
  (models || []).forEach(addRow);
  const table = el("table", { class: "grid-table" }, el("thead", {}, el("tr", {}, el("th", { text: "Model" }), el("th", { text: "Context (tokens)" }), el("th", { text: "$ per 1M in" }), el("th", { text: "$ per 1M out" }), el("th", {}))), tbody);
  return {
    node: el("div", {}, el("div", { class: "table-wrap" }, table), el("button", { class: "btn quiet", type: "button", text: "Add a model by name", onclick: () => addRow() })),
    read: () => [...tbody.rows].map((tr) => { const [id, context, priceIn, priceOut] = [...tr.querySelectorAll("input")].map((i) => i.value.trim()); return { id, context, priceIn, priceOut }; }).filter((m) => m.id),
  };
}

function providerForm(base, onDone) {
  const isAgent = base.kind === "agent";
  const name = el("input", { value: base.name || "", required: true });
  const baseUrl = el("input", { value: base.baseUrl || "", placeholder: "https://api.example.com/v1", inputMode: "url" });
  const keyEnv = el("input", { value: base.keyEnv || "", placeholder: "MY_API_KEY", autocapitalize: "characters", spellcheck: false });
  const key = el("input", { type: "password", autocomplete: "off", placeholder: base.key?.has ? "Leave empty to keep the current key" : "Paste a key, or leave empty" });
  const command = el("input", { value: base.command || "", placeholder: "myagent --prompt {prompt}", spellcheck: false });
  const rows = modelRows(base.models);
  const status = el("p", { class: "status", role: "status" });
  const form = el("form", { class: "card" });
  form.append(el("h3", { text: base.id ? `Edit ${base.name}` : `Add ${base.name}` }), field("Name", name));
  if (isAgent) {
    if (base.agent === "custom") form.append(field("Command", command, "Started directly, not through a shell. {prompt} is replaced with your prompt; without it the prompt is sent on standard input. {model} is replaced with the model name."));
    else form.append(el("p", { class: "meta", text: `Uses the ${base.agent} command already installed and signed in on this computer. It runs in your working folder (see Settings) and can read and change files there, within what the agent itself allows.` }));
    form.append(el("p", { class: "meta", text: "Models are optional for an agent. Leave the list empty to use its own default." }));
  } else {
    form.append(
      field("Address", baseUrl, base.kind === "openai" ? "The part before /chat/completions." : null),
      el("div", { class: "two" }, field("Read the key from this environment variable", keyEnv, "Safest. Set it in your shell before starting tandemdesk."), field("Or save a key on this computer", key, base.key?.has ? `A key is in use (from ${base.key.from === "environment" ? "the environment" : "a saved key"}${base.key.tail ? `, ending ${base.key.tail}` : ""}).` : "Kept in a private file in your tandemdesk settings. Never shown again.")),
    );
    if (base.keys) form.append(el("p", { class: "meta" }, "Create a key at ", el("a", { href: base.keys, target: "_blank", rel: "noreferrer noopener", text: base.keys.replace("https://", "") }), ". Usage is billed by that service."));
  }
  if (!isAgent) form.append(el("p", { class: "meta", text: "You can leave the model list empty. After you add the service, the desk asks it which models it has." }));
  form.append(rows.node, status, el("div", { class: "row" }, el("button", { class: "btn primary", type: "submit", text: base.id ? "Save" : "Add" }), el("button", { class: "btn", type: "button", text: "Cancel", onclick: onDone })));
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    status.className = "status";
    status.textContent = "Saving…";
    try {
      const saved = await api("api/providers", { method: "POST", body: { id: base.id, kind: base.kind, agent: base.agent, name: name.value, baseUrl: baseUrl.value, keyEnv: keyEnv.value, command: command.value, models: rows.read(), fallbacks: base.fallbacks } });
      if (key.value.trim()) await api(`api/providers/${saved.id}/key`, { method: "PUT", body: { key: key.value.trim() } });
      key.value = "";
      await refresh();
      onDone();
      if (!isAgent && !saved.models.length) fetchModels(saved.id);
    } catch (error) {
      status.className = "status bad";
      status.textContent = [error.message, error.hint].filter(Boolean).join(" ");
    }
  });
  return form;
}

const checks = new Map();
async function fetchModels(id) {
  checks.set(id, { text: "Checking…" });
  drawModels();
  try {
    const { models } = await api(`api/providers/${id}/models`, { method: "POST" });
    await refresh();
    checks.set(id, { good: true, text: `Connected. ${models.length} ${models.length === 1 ? "model" : "models"} found. This did not send a prompt, so it cost nothing.` });
  } catch (error) {
    checks.set(id, { bad: true, text: [error.message, error.hint].filter(Boolean).join(" ") });
  }
  drawModels();
  drawPanes();
}

let editing = null;
function drawModels() {
  const body = $("models-body");
  body.replaceChildren();
  const done = () => { editing = null; drawModels(); drawPanes(); drawLimits(); };
  if (editing) return body.append(providerForm(editing, done));

  const pick = el("select", { "aria-label": "Kind of model API to add" }, el("option", { value: "", text: "Add a model API or agent…" }), ui.data.presets.map((p) => el("option", { value: p.preset, text: p.name })));
  pick.addEventListener("change", () => {
    const preset = ui.data.presets.find((p) => p.preset === pick.value);
    if (preset) { editing = { ...preset, models: [] }; drawModels(); }
  });
  body.append(el("div", { class: "field" }, pick, el("small", { text: "Anything that speaks the OpenAI chat format works with “Any OpenAI-compatible API”." })));

  for (const p of ui.data.providers) {
    const check = checks.get(p.id);
    const keyText = p.builtin ? "Built in. Sends back canned text so you can try the desk without an account." : p.kind === "agent" ? `Runs the ${p.agent === "custom" ? p.command.split(" ")[0] : p.agent} command on this computer.` : p.key.has ? `Key from ${p.key.from === "environment" ? `the environment (${p.keyEnv})` : "a saved key"}${p.key.tail ? `, ending ${p.key.tail}` : ""}.` : p.keyEnv ? `No key yet: ${p.keyEnv} is not set.` : "No key set (fine for a local service).";
    body.append(
      el(
        "div",
        { class: "card" },
        el("h3", { text: p.name }),
        el("p", { class: "meta", text: [p.baseUrl, keyText, `${p.models?.length || 0} ${p.models?.length === 1 ? "model" : "models"}.`].filter(Boolean).join(" · ") }),
        check ? el("p", { class: `status${check.good ? " good" : check.bad ? " bad" : ""}`, role: "status", text: check.text }) : null,
        p.builtin
          ? null
          : el(
              "div",
              { class: "row" },
              p.kind !== "agent" ? el("button", { class: "btn", type: "button", text: "Check connection and fetch models", onclick: () => fetchModels(p.id) }) : null,
              el("button", { class: "btn", type: "button", text: "Edit", onclick: () => { editing = p; drawModels(); } }),
              p.kind !== "agent" && p.key.from === "saved" ? el("button", { class: "btn", type: "button", text: "Forget saved key", onclick: async () => { await api(`api/providers/${p.id}/key`, { method: "DELETE" }); await refresh(); drawModels(); } }) : null,
              el("button", { class: "btn danger", type: "button", text: "Remove", onclick: async () => { if (!confirm(`Remove ${p.name}? Its saved key is deleted too.`)) return; await api(`api/providers/${p.id}`, { method: "DELETE" }); await refresh(); drawModels(); drawPanes(); drawLimits(); } }),
            ),
      ),
    );
  }
}

// ---- settings dialog -----------------------------------------------------------
function drawSettings() {
  const body = $("settings-body");
  body.replaceChildren();
  const s = ui.data.settings;
  const save = async (patch) => {
    try {
      ui.data.settings = await api("api/settings", { method: "PUT", body: patch });
      return true;
    } catch (error) {
      toast(error.message);
      return false;
    }
  };
  const themes = el("div", { class: "themes" });
  for (const t of ui.data.themes) {
    const swatch = el("div", { class: "swatch" }, el("i"), el("i"), el("i"));
    swatch.style.background = t.colors.canvas;
    [t.colors.text, t.colors.accent, t.colors.muted].forEach((c, i) => (swatch.children[i].style.background = c));
    themes.append(el("button", { class: "theme", type: "button", "aria-pressed": String(s.theme === t.id), onclick: async () => { if (await save({ theme: t.id })) { applyTheme(); drawSettings(); } } }, swatch, t.name, el("small", { text: t.imported ? `Imported from ${t.imported}` : t.appearance === "dark" ? "Dark" : "Light" })));
  }
  const budget = el("input", { type: "number", min: "0", step: "any", value: s.budgetDaily ?? "", placeholder: "No budget" });
  budget.addEventListener("change", async () => { if (await save({ budgetDaily: budget.value === "" ? null : budget.value })) { await refresh(); ui.today = ui.data.today; drawToday(); } });
  const workdir = el("input", { value: s.workdir ?? "", placeholder: "Your home folder", spellcheck: false });
  workdir.addEventListener("change", async () => { if (!(await save({ workdir: workdir.value.trim() || null }))) workdir.value = ui.data.settings.workdir ?? ""; else { await refresh(); drawSkills(); } });
  body.append(
    el("div", {}, el("h3", { text: "Theme" }), el("p", { class: "meta", text: "Drop a theme file in the themes folder of your tandemdesk settings to add your own. Themes exported from T3 Code work too." }), themes),
    field("Daily budget, in dollars", budget, "Draws a bar under Today with a marker for an even pace through the day. It is a guide: the desk does not block anything."),
    field("Working folder for agents", workdir, "Command-line agents start here. Skills in this folder's .claude/skills are listed too."),
  );
}

// ---- wiring -------------------------------------------------------------------
function closeDrawers() {
  for (const [id, button] of [["rail", "toggle-rail"], ["dials", "toggle-dials"]]) {
    $(id).classList.remove("open");
    $(button).setAttribute("aria-expanded", "false");
  }
}
function drawer(id, button) {
  $(button).addEventListener("click", () => {
    const open = !$(id).classList.contains("open");
    closeDrawers();
    $(id).classList.toggle("open", open);
    $(button).setAttribute("aria-expanded", String(open));
  });
}

async function boot() {
  ui.data = await api("api/state");
  ui.skills = ui.data.settings.skills || [];
  ui.draft = defaultPanes();
  applyTheme();
  setupRings();
  drawThreads();
  drawPanes();
  drawLimits();
  drawToday();
  drawSkills();
  watchGauges();

  const prompt = $("prompt");
  const grow = () => { prompt.style.height = "auto"; prompt.style.height = `${Math.min(prompt.scrollHeight, window.innerHeight * 0.38)}px`; };
  prompt.addEventListener("input", grow);
  prompt.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); $("composer").requestSubmit(); }
  });
  $("composer").addEventListener("submit", (e) => {
    e.preventDefault();
    const text = prompt.value.trim();
    if (!text || ui.busy.size) return;
    prompt.value = "";
    grow();
    send(text);
  });
  $("stop").addEventListener("click", () => ui.thread && api(`api/threads/${ui.thread.id}/stop`, { method: "POST", body: {} }).catch(() => {}));
  $("new-thread").addEventListener("click", newThread);
  $("add-pane").addEventListener("click", () => changePanes([...panes().map((p) => ({ provider: p.provider, model: p.model })), firstChoice()]));
  $("open-models").addEventListener("click", () => { editing = null; closeDrawers(); drawModels(); $("models-dialog").showModal(); });
  $("open-settings").addEventListener("click", () => { closeDrawers(); drawSettings(); $("settings-dialog").showModal(); });
  for (const button of document.querySelectorAll("[data-close]")) button.addEventListener("click", () => button.closest("dialog").close());
  drawer("rail", "toggle-rail");
  drawer("dials", "toggle-dials");
  const skillsButton = $("skills-button");
  const pop = $("skills-pop");
  const closePop = () => { pop.hidden = true; skillsButton.setAttribute("aria-expanded", "false"); };
  skillsButton.addEventListener("click", () => { pop.hidden = !pop.hidden; skillsButton.setAttribute("aria-expanded", String(!pop.hidden)); });
  document.addEventListener("click", (e) => { if (!pop.hidden && !e.target.closest(".popover-host")) closePop();
    if (!e.target.closest(".model-pick")) for (const menu of document.querySelectorAll(".model-menu:not([hidden])")) { menu.hidden = true; menu.previousElementSibling.setAttribute("aria-expanded", "false"); }
  });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") { if (!pop.hidden) { closePop(); skillsButton.focus(); } closeDrawers(); } });
  prompt.focus();
}

boot().catch((error) => {
  document.body.append(el("p", { class: "toast show", text: `tandemdesk could not start: ${error.message}` }));
});
