#!/usr/bin/env node
// Stands in for a command-line agent in tests. It reads the prompt from
// standard input and answers in the format named by its first argument.
let input = "";
process.stdin.setEncoding("utf8");
for await (const chunk of process.stdin) input += chunk;
const mode = process.argv[2];
const say = (o) => console.log(JSON.stringify(o));
if (mode === "claude") {
  say({ type: "system", subtype: "init", session_id: "sess-123" });
  say({ type: "assistant", message: { content: [{ type: "tool_use", name: "Read", input: { file_path: "README.md" } }] } });
  say({ type: "assistant", message: { content: [{ type: "text", text: `Heard: ${input.trim()}` }] } });
  say({ type: "result", is_error: false, usage: { input_tokens: 10, cache_read_input_tokens: 90, output_tokens: 7 }, total_cost_usd: 0.0123 });
} else if (mode === "codex") {
  say({ type: "thread.started", thread_id: "th-9" });
  say({ type: "item.completed", item: { type: "command_execution", command: "ls" } });
  say({ type: "item.completed", item: { type: "agent_message", text: `Heard: ${input.trim()}` } });
  say({ type: "turn.completed", usage: { input_tokens: 5, cached_input_tokens: 5, output_tokens: 3 } });
} else if (mode === "fail") {
  console.error("boom: not signed in");
  process.exit(3);
} else if (mode === "hang") {
  process.stdout.write("started\n");
  setInterval(() => {}, 1000);
} else if (mode === "args") {
  process.stdout.write(JSON.stringify({ args: process.argv.slice(3), input }));
} else {
  process.stdout.write(`plain: ${input.trim()}`);
}
