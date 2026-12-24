// Google's Gemini API.
import { sse } from "../sse.mjs";
import { request } from "./index.mjs";

const auth = (key) => (key ? { "x-goog-api-key": key } : {});
const bare = (model) => String(model).replace(/^models\//, "");

export async function* stream(provider, req, { fetcher } = {}) {
  const body = { contents: req.messages.map((m) => ({ role: m.role === "assistant" ? "model" : "user", parts: [{ text: m.content }] })) };
  if (req.system) body.systemInstruction = { parts: [{ text: req.system }] };
  const url = `${provider.baseUrl}/models/${encodeURIComponent(bare(req.model))}:streamGenerateContent?alt=sse`;
  const res = await request(url, { headers: auth(req.key), body, signal: req.signal }, req.key, fetcher);
  let reason = null;
  let usage = null;
  for await (const { data } of sse(res.body)) {
    let chunk;
    try {
      chunk = JSON.parse(data);
    } catch {
      continue;
    }
    const candidate = chunk.candidates?.[0];
    for (const part of candidate?.content?.parts || []) {
      if (typeof part.text === "string" && part.text && !part.thought) yield { type: "text", text: part.text };
    }
    if (candidate?.finishReason) reason = candidate.finishReason;
    if (chunk.promptFeedback?.blockReason) reason = `blocked: ${chunk.promptFeedback.blockReason}`;
    if (chunk.usageMetadata) usage = chunk.usageMetadata;
  }
  if (usage) yield { type: "usage", input: usage.promptTokenCount ?? null, output: (usage.candidatesTokenCount ?? 0) + (usage.thoughtsTokenCount ?? 0) };
  yield { type: "stop", reason: reason === "STOP" || !reason ? "end" : reason === "MAX_TOKENS" ? "length" : String(reason).toLowerCase() };
}

export async function models(provider, key, { fetcher } = {}) {
  const res = await request(`${provider.baseUrl}/models?pageSize=200`, { headers: auth(key) }, key, fetcher);
  const json = await res.json();
  return (json.models || [])
    .filter((m) => !m.supportedGenerationMethods || m.supportedGenerationMethods.includes("generateContent"))
    .map((m) => ({ id: bare(m.name), context: m.inputTokenLimit ?? null }))
    .sort((a, b) => a.id.localeCompare(b.id));
}
