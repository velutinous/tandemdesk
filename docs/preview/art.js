// The engraved hills behind the desk: rows of ridgelines drawn as thin
// strokes, the same on every visit because the noise is seeded.
function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function ridges({ width = 1600, height = 900, rows = 46, seed = 7 } = {}) {
  const rand = rng(seed);
  const waves = Array.from({ length: 5 }, (_, i) => ({ f: (i + 1) * (0.6 + rand() * 0.7), p: rand() * Math.PI * 2, a: 1 / (i + 1.4) }));
  const paths = [];
  for (let r = 0; r < rows; r++) {
    const depth = r / (rows - 1);
    const base = height * (0.06 + 1.0 * depth);
    const amp = 30 + 170 * depth * depth;
    const shift = r * 0.21;
    let d = "";
    for (let x = -20; x <= width + 20; x += 16) {
      const u = x / width;
      let n = 0;
      for (const w of waves) n += Math.sin(u * Math.PI * 2 * w.f + w.p + shift * w.f) * w.a;
      const peak = Math.exp(-((u - 0.62 + 0.1 * Math.sin(shift)) ** 2) / 0.05);
      const y = base - amp * (0.5 * n + 0.9 * peak);
      d += `${d ? "L" : "M"}${x.toFixed(0)} ${y.toFixed(1)}`;
    }
    paths.push({ d, opacity: 0.14 + 0.4 * depth });
  }
  return paths;
}

export function draw(svg, { stroke = "#dfe5e8", show = true } = {}) {
  svg.replaceChildren();
  svg.setAttribute("viewBox", "0 0 1600 900");
  if (!show) return;
  const ns = "http://www.w3.org/2000/svg";
  for (const { d, opacity } of ridges()) {
    const path = document.createElementNS(ns, "path");
    path.setAttribute("d", d);
    path.setAttribute("fill", "none");
    path.setAttribute("stroke", stroke);
    path.setAttribute("stroke-width", "1");
    path.setAttribute("stroke-opacity", opacity.toFixed(3));
    path.setAttribute("vector-effect", "non-scaling-stroke");
    svg.append(path);
  }
}
