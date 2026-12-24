// The list of AI services the desk knows how to talk to, the checks that
// keep a key from leaving for the wrong place, and one entry point to run any
// of them.
import * as openai from "./openai.mjs";
import * as anthropic from "./anthropic.mjs";
import * as gemini from "./gemini.mjs";
import * as ollama from "./ollama.mjs";
import * as agent from "./agent.mjs";
import * as demo from "./demo.mjs";

export const ADAPTERS = { openai, anthropic, gemini, ollama, agent, demo };

// Ready-made starting points for the "Add a model API" dialog. Every one of
// them can be edited, and "custom" covers anything that speaks the OpenAI
// chat format.
export const PRESETS = [
  { preset: "anthropic", name: "Anthropic", kind: "anthropic", baseUrl: "https://api.anthropic.com", keyEnv: "ANTHROPIC_API_KEY", keys: "https://platform.claude.com/settings/keys" },
  { preset: "openai", name: "OpenAI", kind: "openai", baseUrl: "https://api.openai.com/v1", keyEnv: "OPENAI_API_KEY", keys: "https://platform.openai.com/api-keys" },
  { preset: "gemini", name: "Google Gemini", kind: "gemini", baseUrl: "https://generativelanguage.googleapis.com/v1beta", keyEnv: "GEMINI_API_KEY", keys: "https://aistudio.google.com/apikey" },
  { preset: "openrouter", name: "OpenRouter", kind: "openai", baseUrl: "https://openrouter.ai/api/v1", keyEnv: "OPENROUTER_API_KEY", keys: "https://openrouter.ai/keys" },
  { preset: "groq", name: "Groq", kind: "openai", baseUrl: "https://api.groq.com/openai/v1", keyEnv: "GROQ_API_KEY", keys: "https://console.groq.com/keys" },
  { preset: "mistral", name: "Mistral", kind: "openai", baseUrl: "https://api.mistral.ai/v1", keyEnv: "MISTRAL_API_KEY", keys: "https://console.mistral.ai/api-keys" },
  { preset: "deepseek", name: "DeepSeek", kind: "openai", baseUrl: "https://api.deepseek.com", keyEnv: "DEEPSEEK_API_KEY", keys: "https://platform.deepseek.com/api_keys" },
  { preset: "xai", name: "xAI", kind: "openai", baseUrl: "https://api.x.ai/v1", keyEnv: "XAI_API_KEY", keys: "https://console.x.ai" },
  { preset: "ollama", name: "Ollama (on this computer)", kind: "ollama", baseUrl: "http://127.0.0.1:11434", keyEnv: "" },
  { preset: "lmstudio", name: "LM Studio (on this computer)", kind: "openai", baseUrl: "http://127.0.0.1:1234/v1", keyEnv: "" },
  { preset: "custom", name: "Any OpenAI-compatible API", kind: "openai", baseUrl: "", keyEnv: "" },
  { preset: "claude-code", name: "Claude Code", kind: "agent", agent: "claude" },
  { preset: "codex", name: "Codex", kind: "agent", agent: "codex" },
  { preset: "gemini-cli", name: "Gemini CLI", kind: "agent", agent: "gemini" },
  { preset: "command", name: "Any command-line agent", kind: "agent", agent: "custom", command: "" },
];

export class ProviderError extends Error {
  constructor(message, { status = null, hint = null } = {}) {
    super(message);
    this.name = "ProviderError";
    this.status = status;
    this.hint = hint;
  }
}

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

export function isLoopback(host) {
  return LOOPBACK.has(String(host).toLowerCase());
}

// A key may only travel over https, or to this same computer.
export function checkUrl(baseUrl, hasKey) {
  let url;
  try {
    url = new URL(baseUrl);
  } catch {
    throw new ProviderError("The address is not a valid URL.", { hint: "It should look like https://api.example.com/v1" });
  }
  if (!["http:", "https:"].includes(url.protocol)) throw new ProviderError("The address must start with http:// or https://");
  if (url.username || url.password) throw new ProviderError("Do not put a name or password inside the address.");
  if (hasKey && url.protocol !== "https:" && !isLoopback(url.hostname)) {
    throw new ProviderError("Refusing to send an API key over plain http to another machine.", { hint: "Use an https address, or remove the key if this service does not need one." });
  }
  return url;
}

const ENV_NAME = /^[A-Z][A-Z0-9_]{1,63}$/;

// Cleans up what the dialog or the config file gives us.
export function normalise(input) {
  const kind = input.kind;
  if (!ADAPTERS[kind] || kind === "demo") throw new ProviderError("Unknown kind of provider.");
  const name = String(input.name || "").trim().slice(0, 60);
  if (!name) throw new ProviderError("Give it a name.");
  const out = { id: input.id, name, kind, models: cleanModels(input.models) };
  if (kind === "agent") {
    out.agent = ["claude", "codex", "gemini", "custom"].includes(input.agent) ? input.agent : "custom";
    out.command = String(input.command || "").trim().slice(0, 500);
    if (out.agent === "custom" && !out.command) throw new ProviderError("Type the command that starts the agent.", { hint: "For example: myagent --prompt {prompt}" });
    return out;
  }
  out.baseUrl = String(input.baseUrl || "").trim().replace(/\/+$/, "");
  out.keyEnv = String(input.keyEnv || "").trim();
  if (out.keyEnv && !ENV_NAME.test(out.keyEnv)) throw new ProviderError("The environment variable name should be capitals, digits and underscores, like MY_API_KEY.");
  checkUrl(out.baseUrl, false);
  if (kind === "anthropic") out.fallbacks = input.fallbacks !== false;
  return out;
}

function cleanModels(models) {
  if (!Array.isArray(models)) return [];
  const seen = new Set();
  const out = [];
  for (const m of models) {
    const entry = typeof m === "string" ? { id: m } : m || {};
    const mid = String(entry.id || "").trim().slice(0, 200);
    if (!mid || seen.has(mid)) continue;
    seen.add(mid);
    const num = (v) => (v === "" || v == null || !Number.isFinite(Number(v)) || Number(v) < 0 ? null : Number(v));
    out.push({ id: mid, context: num(entry.context), priceIn: num(entry.priceIn), priceOut: num(entry.priceOut) });
  }
  return out.slice(0, 500);
}

// Keys live in their own file, never in the provider list, and an environment
// variable always wins over a stored key.
export class Keys {
  constructor(store, env = process.env) {
    this.store = store;
    this.env = env;
  }
  get(provider) {
    if (provider.keyEnv && this.env[provider.keyEnv]) return { key: this.env[provider.keyEnv], from: "environment" };
    const saved = this.store.read("keys.json", {})[provider.id];
    return saved ? { key: saved, from: "saved" } : { key: null, from: null };
  }
  set(providerId, key) {
    const all = this.store.read("keys.json", {});
    all[providerId] = String(key).trim();
    this.store.write("keys.json", all, 0o600);
  }
  remove(providerId) {
    const all = this.store.read("keys.json", {});
    delete all[providerId];
    this.store.write("keys.json", all, 0o600);
  }
  // What the browser is allowed to know: where the key comes from and its
  // last four characters.
  status(provider) {
    const { key, from } = this.get(provider);
    return { has: Boolean(key), from, tail: key && key.length >= 12 ? key.slice(-4) : null };
  }
}

// Scrubs a key out of any text before it is shown or stored.
export function scrub(text, key) {
  let out = String(text ?? "");
  if (key && key.length >= 6) out = out.split(key).join("[key hidden]");
  return out.replace(/\b(sk-[A-Za-z0-9_-]{16,}|AIza[0-9A-Za-z_-]{20,}|Bearer\s+[A-Za-z0-9._-]{16,})/g, "[key hidden]");
}

export function hintFor(status) {
  if (status === 401) return "The service rejected the key. Check that it is the right key and has not been revoked.";
  if (status === 403) return "The key is valid but is not allowed to do this. Check the key's permissions and the model's access.";
  if (status === 404) return "The service did not recognise the address or the model name.";
  if (status === 429) return "You have hit a rate limit or run out of credit. Wait a little, or check your plan.";
  if (status >= 500) return "The service had a problem of its own. Try again in a moment.";
  return null;
}

// A fetch that never follows a redirect, so a key cannot be carried to
// another host.
export async function request(url, { headers = {}, body, signal, method } = {}, key = null, fetcher = fetch) {
  let res;
  try {
    res = await fetcher(url, {
      method: method || (body ? "POST" : "GET"),
      headers: body ? { "content-type": "application/json", ...headers } : headers,
      body: body ? JSON.stringify(body) : undefined,
      redirect: "error",
      signal,
    });
  } catch (error) {
    if (error?.name === "AbortError") throw error;
    const cause = error?.cause?.code || error?.cause?.message || error?.message || "unknown";
    throw new ProviderError(`Could not reach ${new URL(url).host}.`, { hint: scrub(`Check the address and that the service is running (${cause}).`, key) });
  }
  if (!res.ok) {
    let detail = "";
    try {
      const text = (await res.text()).slice(0, 2000);
      try {
        const j = JSON.parse(text);
        detail = j?.error?.message || j?.error || j?.message || text;
        if (typeof detail !== "string") detail = JSON.stringify(detail);
      } catch {
        detail = text;
      }
    } catch {}
    throw new ProviderError(scrub(`The service answered ${res.status}${detail ? `: ${detail.slice(0, 400)}` : "."}`, key), { status: res.status, hint: hintFor(res.status) });
  }
  return res;
}

// Runs one reply. Yields:
//   { type: "text", text }           a piece of the reply
//   { type: "note", text }           something the agent did (tool use)
//   { type: "usage", input, output, cost? }
//   { type: "limits", bars }
//   { type: "session", id }          for agents that can resume
//   { type: "stop", reason }
export async function* run(provider, req, deps = {}) {
  const adapter = ADAPTERS[provider.kind];
  if (!adapter) throw new ProviderError("Unknown kind of provider.");
  if (provider.kind !== "agent" && provider.kind !== "demo") checkUrl(provider.baseUrl, Boolean(req.key));
  yield* adapter.stream(provider, req, deps);
}

export async function models(provider, key, deps = {}) {
  const adapter = ADAPTERS[provider.kind];
  if (!adapter?.models) return [];
  if (provider.kind !== "agent" && provider.kind !== "demo") checkUrl(provider.baseUrl, Boolean(key));
  return adapter.models(provider, key, deps);
}
