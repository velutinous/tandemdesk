// Ollama, for models that run on this computer.
import { ndjson } from "../sse.mjs";
import { request, ProviderError } from "./index.mjs";

const auth = (key) => (key ? { authorization: `Bearer ${key}` } : {});

export async function* stream(provider, req, { fetcher } = {}) {
  const messages = [];
  if (req.system) messages.push({ role: "system", content: req.system });
  for (const m of req.messages) messages.push({ role: m.role, content: m.content });
  const res = await request(`${provider.baseUrl}/api/chat`, { headers: auth(req.key), body: { model: req.model, messages, stream: true }, signal: req.signal }, req.key, fetcher);
  let reason = "end";
  for await (const line of ndjson(res.body)) {
    let chunk;
    try {
      chunk = JSON.parse(line);
    } catch {
      continue;
    }
    if (chunk.error) throw new ProviderError(String(chunk.error).slice(0, 400));
    if (chunk.message?.content) yield { type: "text", text: chunk.message.content };
    if (chunk.done) {
      if (chunk.done_reason === "length") reason = "length";
      yield { type: "usage", input: chunk.prompt_eval_count ?? null, output: chunk.eval_count ?? null, cost: 0 };
    }
  }
  yield { type: "stop", reason };
}

export async function models(provider, key, { fetcher } = {}) {
  const res = await request(`${provider.baseUrl}/api/tags`, { headers: auth(key) }, key, fetcher);
  const json = await res.json();
  return (json.models || []).map((m) => ({ id: m.name || m.model, context: null })).filter((m) => m.id).sort((a, b) => a.id.localeCompare(b.id));
}
