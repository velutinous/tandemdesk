// Coding agents that are already installed on this computer, driven through
// their own command line. The desk never runs a shell: the command is split
// into arguments once and started directly.
import { spawn } from "node:child_process";
import { homedir } from "node:os";
import { ndjson } from "../sse.mjs";
import { ProviderError } from "./index.mjs";

// Splits a command the way a shell would for simple cases: spaces separate,
// quotes group. Nothing is expanded or run.
export function split(command) {
  const out = [];
  let cur = "";
  let quote = null;
  let had = false;
  for (const ch of String(command)) {
    if (quote) {
      if (ch === quote) quote = null;
      else cur += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      had = true;
    } else if (/\s/.test(ch)) {
      if (cur || had) out.push(cur);
      cur = "";
      had = false;
    } else cur += ch;
  }
  if (quote) throw new ProviderError("The command has a quote that is never closed.");
  if (cur || had) out.push(cur);
  return out;
}

// Earlier turns, written out for agents that cannot pick a session back up.
export function transcript(messages) {
  if (messages.length <= 1) return messages[0]?.content || "";
  const earlier = messages.slice(0, -1).map((m) => `${m.role === "assistant" ? "Assistant" : "User"}: ${m.content}`).join("\n\n");
  return `Earlier in this conversation:\n\n${earlier}\n\nNow answer this:\n\n${messages.at(-1).content}`;
}

const modelArg = (model, flag) => (model && model !== "default" ? [flag, model] : []);

// What to start for each kind of agent. The prompt always goes in on standard
// input unless a custom command asks for it as an argument.
export function plan(provider, req) {
  const last = req.messages.at(-1)?.content || "";
  const fresh = !req.session;
  const withSystem = (text) => (req.system && fresh ? `${req.system}\n\n${text}` : text);
  if (provider.agent === "claude") {
    const args = ["-p", "--output-format", "stream-json", "--verbose", ...modelArg(req.model, "--model")];
    if (req.session) args.push("--resume", req.session);
    return { cmd: "claude", args, stdin: withSystem(req.session ? last : transcript(req.messages)), parse: "claude" };
  }
  if (provider.agent === "codex") {
    const args = req.session ? ["exec", "resume", req.session, "--json", ...modelArg(req.model, "--model"), "-"] : ["exec", "--json", ...modelArg(req.model, "--model"), "-"];
    return { cmd: "codex", args, stdin: withSystem(req.session ? last : transcript(req.messages)), parse: "codex" };
  }
  if (provider.agent === "gemini") {
    return { cmd: "gemini", args: [...modelArg(req.model, "-m")], stdin: withSystem(transcript(req.messages)), parse: "text" };
  }
  const parts = split(provider.command || "");
  if (!parts.length) throw new ProviderError("This agent has no command set.");
  const prompt = withSystem(transcript(req.messages));
  let inArgs = false;
  const args = parts.slice(1).map((a) => {
    if (a.includes("{prompt}")) inArgs = true;
    return a.replaceAll("{prompt}", prompt).replaceAll("{model}", req.model && req.model !== "default" ? req.model : "");
  });
  return { cmd: parts[0], args, stdin: inArgs ? "" : prompt, parse: "text" };
}

// Reads one line of Claude Code's stream-json output.
export function readClaude(line) {
  let e;
  try {
    e = JSON.parse(line);
  } catch {
    return [];
  }
  const out = [];
  if (e.type === "system" && e.subtype === "init" && e.session_id) out.push({ type: "session", id: e.session_id });
  if (e.type === "assistant") {
    for (const block of e.message?.content || []) {
      if (block.type === "text" && block.text) out.push({ type: "text", text: block.text });
      if (block.type === "tool_use") out.push({ type: "note", text: `Used ${block.name}${describe(block.input)}` });
    }
  }
  if (e.type === "result") {
    const u = e.usage || {};
    out.push({
      type: "usage",
      input: (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0),
      output: u.output_tokens ?? null,
      cost: typeof e.total_cost_usd === "number" ? e.total_cost_usd : undefined,
    });
    if (e.is_error) out.push({ type: "error", text: String(e.result || e.subtype || "The agent reported an error.").slice(0, 600) });
  }
  return out;
}

function describe(input) {
  const value = input?.file_path || input?.path || input?.command || input?.pattern || input?.url;
  return value ? `: ${String(value).slice(0, 120)}` : "";
}

// Reads one line of Codex's --json output.
export function readCodex(line) {
  let e;
  try {
    e = JSON.parse(line);
  } catch {
    return line.trim() ? [{ type: "text", text: line + "\n" }] : [];
  }
  const out = [];
  if (e.type === "thread.started" && e.thread_id) out.push({ type: "session", id: e.thread_id });
  if (e.type === "item.completed") {
    const item = e.item || {};
    if (item.type === "agent_message" && item.text) out.push({ type: "text", text: item.text + "\n\n" });
    else if (item.type === "command_execution" && item.command) out.push({ type: "note", text: `Ran: ${String(item.command).slice(0, 120)}` });
    else if (item.type === "file_change") out.push({ type: "note", text: "Changed files" });
  }
  if (e.type === "turn.completed" && e.usage) out.push({ type: "usage", input: (e.usage.input_tokens || 0) + (e.usage.cached_input_tokens || 0), output: e.usage.output_tokens ?? null });
  if (e.type === "error" || e.type === "turn.failed") out.push({ type: "error", text: String(e.message || e.error?.message || "The agent reported an error.").slice(0, 600) });
  return out;
}

export async function* stream(provider, req, { spawner = spawn } = {}) {
  const { cmd, args, stdin, parse } = plan(provider, req);
  const child = spawner(cmd, args, { cwd: req.workdir || homedir(), env: process.env, stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
  let failed = null;
  let stderr = "";
  const closed = new Promise((resolve) => {
    child.once("error", (error) => {
      failed = error;
      resolve(null);
    });
    child.once("close", (code) => resolve(code));
  });
  child.stderr.on("data", (d) => {
    if (stderr.length < 4000) stderr += d.toString();
  });
  const stop = () => {
    child.kill("SIGTERM");
    setTimeout(() => child.exitCode == null && child.kill("SIGKILL"), 2000).unref();
  };
  if (req.signal?.aborted) stop();
  req.signal?.addEventListener("abort", stop, { once: true });
  child.stdin.on("error", () => {});
  child.stdin.end(stdin);

  let agentError = null;
  try {
    if (parse === "text") {
      const decoder = new TextDecoder();
      for await (const chunk of child.stdout) {
        const text = decoder.decode(chunk, { stream: true });
        if (text) yield { type: "text", text };
      }
    } else {
      const read = parse === "claude" ? readClaude : readCodex;
      for await (const line of ndjson(child.stdout)) {
        for (const event of read(line)) {
          if (event.type === "error") agentError = event.text;
          else yield event;
        }
      }
    }
  } catch (error) {
    if (!req.signal?.aborted) throw error;
  }
  const code = await closed;
  req.signal?.removeEventListener("abort", stop);
  if (req.signal?.aborted) throw Object.assign(new Error("stopped"), { name: "AbortError" });
  if (failed) {
    if (failed.code === "ENOENT") throw new ProviderError(`"${cmd}" is not installed on this computer, or is not on the PATH.`, { hint: "Install it and sign in from a terminal first, then try again." });
    throw new ProviderError(`Could not start "${cmd}": ${failed.message}`);
  }
  if (agentError) throw new ProviderError(agentError);
  if (code !== 0) throw new ProviderError(`"${cmd}" stopped with exit code ${code}.`, { hint: stderr.trim().split("\n").slice(-3).join(" ").slice(0, 400) || null });
  yield { type: "stop", reason: "end" };
}

export async function models(provider) {
  return provider.models?.length ? provider.models.map((m) => ({ id: m.id, context: m.context ?? null })) : [{ id: "default", context: null }];
}
