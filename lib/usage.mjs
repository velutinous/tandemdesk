// A ledger of what each reply used. Cost is only ever worked out from a
// price the user typed in, or a figure the agent itself reported.
import { appendFileSync, readFileSync } from "node:fs";

export function day(date = new Date()) {
  const p = (n) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}`;
}

// price: { input, output } in dollars per million tokens. null when unknown.
export function cost(usage, price) {
  if (usage?.cost != null) return usage.cost;
  if (!price || price.input == null || price.output == null) return null;
  if (usage?.input == null || usage?.output == null) return null;
  return (usage.input * Number(price.input) + usage.output * Number(price.output)) / 1e6;
}

export class Ledger {
  constructor(store) {
    this.store = store;
  }
  add(entry, at = new Date()) {
    appendFileSync(this.store.path("usage", `${day(at)}.jsonl`), JSON.stringify({ at: at.toISOString(), ...entry }) + "\n", { mode: 0o600 });
  }
  today(at = new Date()) {
    const totals = { replies: 0, input: 0, output: 0, cost: 0, unpriced: 0 };
    let text = "";
    try {
      text = readFileSync(this.store.path("usage", `${day(at)}.jsonl`), "utf8");
    } catch {}
    for (const line of text.split("\n")) {
      if (!line) continue;
      try {
        const e = JSON.parse(line);
        totals.replies += 1;
        totals.input += e.input || 0;
        totals.output += e.output || 0;
        if (e.cost == null) totals.unpriced += 1;
        else totals.cost += e.cost;
      } catch {}
    }
    return totals;
  }
}
