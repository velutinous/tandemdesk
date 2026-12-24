// Turns the rate-limit headers a provider sends into bars the desk can draw.

// "6m0s", "1s", "250ms", "1h2m3.5s" -> milliseconds
export function span(text) {
  if (text == null) return null;
  const s = String(text).trim();
  if (/^\d+(\.\d+)?$/.test(s)) return Number(s) * 1000;
  let total = 0;
  let matched = false;
  for (const m of s.matchAll(/(\d+(?:\.\d+)?)(ms|h|m|s)/g)) {
    matched = true;
    total += Number(m[1]) * { ms: 1, s: 1000, m: 60000, h: 3600000 }[m[2]];
  }
  return matched ? total : null;
}

function resetAt(value, now) {
  if (value == null) return null;
  const date = Date.parse(value);
  if (!Number.isNaN(date) && /[-:T]/.test(String(value))) return date;
  const ms = span(value);
  return ms == null ? null : now + ms;
}

function bar(label, limit, remaining, reset, now) {
  const l = Number(limit);
  const r = Number(remaining);
  if (!Number.isFinite(l) || !Number.isFinite(r) || l <= 0) return null;
  return { label, limit: l, remaining: Math.max(0, r), used: Math.min(1, Math.max(0, (l - r) / l)), resetAt: resetAt(reset, now) };
}

// Accepts a Headers object or a plain object. Understands Anthropic's
// anthropic-ratelimit-* headers and the x-ratelimit-* family most
// OpenAI-compatible services send.
export function fromHeaders(headers, now = Date.now()) {
  const get = (name) => (typeof headers?.get === "function" ? headers.get(name) : headers?.[name]) ?? null;
  const bars = [];
  const add = (b) => b && bars.push(b);
  for (const [label, key] of [["Requests", "requests"], ["Tokens", "tokens"], ["Input tokens", "input-tokens"], ["Output tokens", "output-tokens"]]) {
    add(bar(label, get(`anthropic-ratelimit-${key}-limit`), get(`anthropic-ratelimit-${key}-remaining`), get(`anthropic-ratelimit-${key}-reset`), now));
  }
  if (!bars.length) {
    for (const [label, key] of [["Requests", "requests"], ["Tokens", "tokens"]]) {
      add(bar(label, get(`x-ratelimit-limit-${key}`), get(`x-ratelimit-remaining-${key}`), get(`x-ratelimit-reset-${key}`), now));
    }
  }
  if (!bars.length) add(bar("Requests", get("x-ratelimit-limit"), get("x-ratelimit-remaining"), get("x-ratelimit-reset"), now));
  return bars;
}

// Level by how much is used. The desk shows the word as well as a colour.
export function level(used) {
  return used >= 1 ? "over" : used >= 0.8 ? "close" : "fine";
}

// How far through a period we are, for the pace marker on a budget bar.
export function dayPace(now = new Date()) {
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  return Math.min(1, (now - start) / 86400000);
}
