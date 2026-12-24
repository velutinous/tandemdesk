// Claude, through Anthropic's official SDK.
import Anthropic from "@anthropic-ai/sdk";
import { fromHeaders } from "../limits.mjs";
import { ProviderError, scrub, hintFor } from "./index.mjs";

// Models whose safety checks can decline a request. For these the API can
// hand the request to another model in the same call when asked to.
const CAN_FALL_BACK = /^claude-(fable-5-[12]|mythos-5-[12]|opus-5(-[56])?|sonnet-5-[56])$/;

export function client(provider, key, fetcher = fetch) {
  const options = {
    maxRetries: 1,
    // Never follow a redirect, so a key cannot be carried to another host.
    fetch: (url, init) => fetcher(url, { ...init, redirect: "error" }),
  };
  if (key) options.apiKey = key;
  if (provider.baseUrl && provider.baseUrl !== "https://api.anthropic.com") options.baseURL = provider.baseUrl;
  try {
    return new Anthropic(options);
  } catch (error) {
    throw new ProviderError("No Anthropic key was found.", { hint: "Set ANTHROPIC_API_KEY, sign in with `ant auth login`, or save a key in the Models dialog." });
  }
}

function wrap(error, key) {
  if (error?.name === "AbortError" || error?.name === "APIUserAbortError") return Object.assign(new Error("stopped"), { name: "AbortError" });
  if (error instanceof ProviderError) return error;
  const status = error?.status ?? null;
  const detail = error?.error?.error?.message || error?.message || "The request failed.";
  if (status == null) return new ProviderError("Could not reach Anthropic.", { hint: scrub(String(detail).slice(0, 300), key) });
  return new ProviderError(scrub(`The service answered ${status}: ${String(detail).slice(0, 400)}`, key), { status, hint: hintFor(status) });
}

export async function* stream(provider, req, { fetcher } = {}) {
  const api = client(provider, req.key, fetcher);
  const params = {
    model: req.model,
    max_tokens: req.maxTokens || 32000,
    messages: req.messages.map((m) => ({ role: m.role, content: m.content })),
    stream: true,
  };
  if (req.system) params.system = req.system;
  const fallbacks = provider.fallbacks !== false && CAN_FALL_BACK.test(req.model);
  let events;
  try {
    const call = fallbacks
      ? api.beta.messages.create({ ...params, betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" }, { signal: req.signal })
      : api.messages.create(params, { signal: req.signal });
    const { data, response } = await call.withResponse();
    events = data;
    const bars = fromHeaders(response.headers);
    if (bars.length) yield { type: "limits", bars };
  } catch (error) {
    throw wrap(error, req.key);
  }
  let input = null;
  let output = null;
  let reason = "end";
  try {
    for await (const event of events) {
      if (event.type === "message_start") {
        const u = event.message?.usage || {};
        input = (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0);
      } else if (event.type === "content_block_start" && event.content_block?.type === "fallback") {
        yield { type: "note", text: `${event.content_block.from?.model || "The model"} declined, so ${event.content_block.to?.model || "another model"} carried on.` };
      } else if (event.type === "content_block_delta" && event.delta?.type === "text_delta") {
        yield { type: "text", text: event.delta.text };
      } else if (event.type === "message_delta") {
        if (event.usage?.output_tokens != null) output = event.usage.output_tokens;
        const stop = event.delta?.stop_reason;
        if (stop === "refusal") reason = "refused";
        else if (stop === "max_tokens") reason = "length";
        else if (stop) reason = "end";
      }
    }
  } catch (error) {
    throw wrap(error, req.key);
  }
  yield { type: "usage", input, output };
  yield { type: "stop", reason };
}

export async function models(provider, key, { fetcher } = {}) {
  const api = client(provider, key, fetcher);
  const out = [];
  try {
    // Read page by page with a cap, so an odd reply from a compatible
    // service can never keep this going for ever.
    let page = await api.models.list({ limit: 100 });
    for (let i = 0; i < 10 && page; i++) {
      if (!Array.isArray(page.data)) throw new ProviderError("The service did not send back a model list.");
      for (const m of page.data) if (m?.id) out.push({ id: m.id, context: m.max_input_tokens ?? null });
      page = page.hasNextPage?.() ? await page.getNextPage() : null;
    }
  } catch (error) {
    throw wrap(error, key);
  }
  return out;
}
