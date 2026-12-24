// Themes are a small set of named colours. The desk ships three, reads any
// JSON file dropped in its themes folder, and can also read a theme exported
// from T3 Code.
const BUILT_IN = [
  {
    id: "silverline",
    name: "Silverline",
    appearance: "dark",
    art: "contours",
    colors: { canvas: "#050607", glass: "#0b0d0f9e", panel: "#0c0e10", line: "#ffffff1f", text: "#f2f3f4", muted: "#a9afb5", accent: "#c9d1d6", accentText: "#07090a", fill: "#dfe5e8", warn: "#ffb84d", bad: "#ff8a8a", code: "#08090a" },
  },
  {
    id: "slate",
    name: "Slate",
    appearance: "dark",
    art: "none",
    colors: { canvas: "#16191c", glass: "#1e2226f2", panel: "#1e2226", line: "#ffffff1a", text: "#eef0f2", muted: "#a4abb2", accent: "#b9c4cc", accentText: "#101316", fill: "#cdd6dc", warn: "#ffb84d", bad: "#ff8a8a", code: "#101316" },
  },
  {
    id: "daybreak",
    name: "Daybreak",
    appearance: "light",
    art: "contours",
    colors: { canvas: "#eceef0", glass: "#ffffffb8", panel: "#ffffff", line: "#0000001f", text: "#14181b", muted: "#4f5961", accent: "#27313a", accentText: "#ffffff", fill: "#27313a", warn: "#8a5200", bad: "#a3262a", code: "#f3f4f6" },
  },
];

const HEX = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const KEYS = Object.keys(BUILT_IN[0].colors);

// Accepts our own format, or a T3 Code theme (which names its colours
// differently), and returns our format. Anything that is not a plain hex
// colour is dropped, so a theme file cannot smuggle in other CSS.
export function read(raw, id) {
  if (!raw || typeof raw !== "object") return null;
  const dark = raw.appearance !== "light";
  const base = BUILT_IN[dark ? 1 : 2].colors;
  const c = raw.colors || {};
  const t3 = "surface" in c || "sidebar" in c || "messageSurface" in c || (!raw.colors?.glass && (raw.canvas || raw.accent));
  const pick = t3
    ? {
        canvas: c.canvas || raw.canvas,
        glass: c.surfaceOverlay || c.surface,
        panel: c.surfaceRaised || c.surface,
        line: c.border,
        text: c.text,
        muted: c.mutedForeground || c.secondaryLabel,
        accent: c.accent || raw.accent,
        accentText: c.accentForeground,
        fill: c.focus || c.accent || raw.accent,
        warn: c.warningForeground || c.warning,
        bad: c.errorForeground || c.error,
        code: c.codeBackground,
      }
    : c;
  const colors = {};
  for (const key of KEYS) colors[key] = typeof pick[key] === "string" && HEX.test(pick[key]) ? pick[key] : base[key];
  return { id, name: String(raw.name || id).slice(0, 60), appearance: dark ? "dark" : "light", art: raw.art === "contours" ? "contours" : "none", colors, imported: t3 ? "T3 Code" : null };
}

export function themes(store) {
  const out = [...BUILT_IN];
  for (const file of store?.list("themes") || []) {
    const id = file.replace(/\.json$/, "").toLowerCase().replace(/[^a-z0-9-]+/g, "-");
    if (!id || out.some((t) => t.id === id)) continue;
    const theme = read(store.read(`themes/${file}`, null), id);
    if (theme) out.push(theme);
  }
  return out;
}
