// A stand-in that needs no account, so the desk can be tried straight away.
// It is not an AI: it sends back canned text and says so.
const stopped = () => Object.assign(new Error("stopped"), { name: "AbortError" });
const sleep = (ms, signal) =>
  new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(stopped());
    const t = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => (clearTimeout(t), reject(stopped())), { once: true });
  });

export const MODELS = [
  { id: "demo-quick", context: 8000 },
  { id: "demo-careful", context: 32000 },
  { id: "demo-coder", context: 64000 },
];

const count = (text) => Math.max(1, Math.round(String(text).length / 4));

export function reply(model, prompt) {
  const short = String(prompt).trim().replace(/\s+/g, " ").slice(0, 120);
  if (model === "demo-careful") {
    return `This is the demo model, not an AI. It sends back canned text so you can see how the desk works before you add a real model.\n\nYou wrote: "${short}"\n\nWhat a real model would give you here:\n\n1. A reply that streams in as it is written.\n2. Token counts and, if you entered a price, the cost.\n3. A context bar that fills as the conversation grows.\n\n\`\`\`js\n// Code blocks are kept as code.\nconst desk = "tandemdesk";\n\`\`\`\n\nOpen **Models** to add your own.`;
  }
  if (model === "demo-coder") {
    return `Demo model, not an AI. A coding model would answer "${short}" with code, which the desk keeps as code:\n\n\`\`\`js\nlet balance = 100;\n\nasync function withdraw(amount) {\n  const seen = balance; // two calls can both read 100\n  await save(seen - amount);\n  balance = seen - amount; // and the second write wins\n}\n\`\`\`\n\nThat sample is canned. Add a real model under **Models** and it writes its own.`;
  }
  return `Demo reply, not an AI. You wrote: "${short}". Add a real model under **Models** to get real answers.`;
}

export async function* stream(provider, req) {
  const last = [...req.messages].reverse().find((m) => m.role === "user")?.content || "";
  const text = reply(req.model, last);
  const pause = provider.pause ?? (req.model === "demo-careful" ? 28 : 12);
  yield { type: "limits", bars: [{ label: "Requests", limit: 50, remaining: 50 - Math.min(50, req.messages.length * 3), used: Math.min(1, (req.messages.length * 3) / 50), resetAt: Date.now() + 60000 }] };
  for (const piece of text.match(/\S+\s*/g) || []) {
    if (req.signal?.aborted) throw stopped();
    if (pause) await sleep(pause, req.signal);
    yield { type: "text", text: piece };
  }
  const input = req.messages.reduce((n, m) => n + count(m.content), 0) + count(req.system || "");
  yield { type: "usage", input, output: count(text) };
  yield { type: "stop", reason: "end" };
}

export async function models() {
  return MODELS.map((m) => ({ id: m.id, context: m.context }));
}
