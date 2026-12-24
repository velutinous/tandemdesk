// The OpenAI chat format, which most services and local runners also speak.
import { sse } from "../sse.mjs";
import { fromHeaders } from "../limits.mjs";
import { request, ProviderError } from "./index.mjs";

const auth = (key) => (key ? { authorization: `Bearer ${key}` } : {});

export async function* stream(provider, req, { fetcher } = {}) {
  const messages = [];
  if (req.system) messages.push({ role: "system", content: req.system });
  for (const m of req.messages) messages.push({ role: m.role, content: m.content });
  const body = { model: req.model, messages, stream: true, stream_options: { include_usage: true } };
  const url = `${provider.baseUrl}/chat/completions`;
  let res;
  try {
    res = await request(url, { headers: auth(req.key), body, signal: req.signal }, req.key, fetcher);
  } catch (error) {
    // Some compatible servers reject the option that asks for token counts.
    if (!(error instanceof ProviderError) || error.status !== 400) throw error;
    delete body.stream_options;
    res = await request(url, { headers: auth(req.key), body, signal: req.signal }, req.key, fetcher);
  }
  const bars = fromHeaders(res.headers);
  if (bars.length) yield { type: "limits", bars };
  let reason = null;
  for await (const { data } of sse(res.body)) {
    if (data === "[DONE]") break;
    let chunk;
    try {
      chunk = JSON.parse(data);
    } catch {
      continue;
    }
    if (chunk.error) throw new ProviderError(String(chunk.error.message || chunk.error).slice(0, 400));
    const choice = chunk.choices?.[0];
    const text = choice?.delta?.content;
    if (typeof text === "string" && text) yield { type: "text", text };
    if (choice?.finish_reason) reason = choice.finish_reason;
    if (chunk.usage) yield { type: "usage", input: chunk.usage.prompt_tokens ?? null, output: chunk.usage.completion_tokens ?? null };
  }
  yield { type: "stop", reason: reason === "stop" ? "end" : reason === "length" ? "length" : reason || "end" };
}

export async function models(provider, key, { fetcher } = {}) {
  const res = await request(`${provider.baseUrl}/models`, { headers: auth(key) }, key, fetcher);
  const json = await res.json();
  const list = Array.isArray(json) ? json : json.data || json.models || [];
  return list
    .map((m) => ({ id: m.id || m.name, context: m.context_length ?? m.context_window ?? null }))
    .filter((m) => m.id)
    .sort((a, b) => a.id.localeCompare(b.id));
}
