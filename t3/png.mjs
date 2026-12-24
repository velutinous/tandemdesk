// Draws the engraved hills as a PNG, with nothing but Node. T3 Code wants a
// picture file beside the theme, and this keeps the build free of a browser.
import { deflateSync } from "node:zlib";
import { ridges } from "../web/art.js";

const TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, "latin1");
  const tail = Buffer.alloc(4);
  tail.writeUInt32BE(crc(Buffer.concat([head.subarray(4), data])), 0);
  return Buffer.concat([head, data, tail]);
}

export function encode(width, height, rgb) {
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) rgb.copy(raw, y * (width * 3 + 1) + 1, y * width * 3, (y + 1) * width * 3);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw, { level: 9 })), chunk("IEND", Buffer.alloc(0))]);
}

const hex = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));

export function art({ width = 1920, height = 1080, canvas = "#050607", line = "#dfe5e8" } = {}) {
  const ink = new Float32Array(width * height);
  const sx = width / 1600;
  const sy = height / 900;
  const dot = (x, y, a) => {
    const x0 = Math.floor(x);
    const y0 = Math.floor(y);
    for (const [px, py, w] of [[x0, y0, (1 - (x - x0)) * (1 - (y - y0))], [x0 + 1, y0, (x - x0) * (1 - (y - y0))], [x0, y0 + 1, (1 - (x - x0)) * (y - y0)], [x0 + 1, y0 + 1, (x - x0) * (y - y0)]]) {
      if (px < 0 || py < 0 || px >= width || py >= height) continue;
      const i = py * width + px;
      ink[i] = Math.min(1, ink[i] + a * w * 0.5);
    }
  };
  for (const { d, opacity } of ridges()) {
    const pts = [...d.matchAll(/[ML](-?[\d.]+) (-?[\d.]+)/g)].map((m) => [Number(m[1]) * sx, Number(m[2]) * sy]);
    for (let i = 0; i < pts.length - 1; i++) {
      const [x1, y1] = pts[i];
      const [x2, y2] = pts[i + 1];
      const steps = Math.ceil(Math.hypot(x2 - x1, y2 - y1) * 2);
      for (let s = 0; s < steps; s++) dot(x1 + ((x2 - x1) * s) / steps, y1 + ((y2 - y1) * s) / steps, opacity);
    }
  }
  const [br, bg, bb] = hex(canvas);
  const [lr, lg, lb] = hex(line);
  const rgb = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const glow = 0.2 * Math.max(0, 1 - Math.hypot((x - width * 0.72) / (width * 0.5), (y - height * 0.08) / (height * 0.6))) ** 2;
      const a = Math.min(1, ink[y * width + x] + glow);
      const i = (y * width + x) * 3;
      rgb[i] = Math.round(br + (lr - br) * a);
      rgb[i + 1] = Math.round(bg + (lg - bg) * a);
      rgb[i + 2] = Math.round(bb + (lb - bb) * a);
    }
  }
  return encode(width, height, rgb);
}
