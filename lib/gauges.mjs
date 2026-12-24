// Live machine readings: processor, memory and disk.
import os from "node:os";
import { readFileSync } from "node:fs";
import { statfs } from "node:fs/promises";

function ticks() {
  let idle = 0;
  let total = 0;
  for (const cpu of os.cpus()) {
    for (const value of Object.values(cpu.times)) total += value;
    idle += cpu.times.idle;
  }
  return { idle, total };
}

// Share of processor time in use between two readings, 0 to 1.
export function cpuBetween(a, b) {
  const total = b.total - a.total;
  if (total <= 0) return 0;
  return Math.min(1, Math.max(0, 1 - (b.idle - a.idle) / total));
}

// Linux counts file cache as "used" in freemem, so prefer MemAvailable there.
export function memory(meminfo) {
  const total = os.totalmem();
  let free = os.freemem();
  try {
    const text = meminfo ?? readFileSync("/proc/meminfo", "utf8");
    const m = /^MemAvailable:\s+(\d+)\s*kB/m.exec(text);
    if (m) free = Number(m[1]) * 1024;
  } catch {}
  return { total, used: Math.max(0, total - free), share: total ? Math.min(1, Math.max(0, (total - free) / total)) : 0 };
}

export async function disk(path) {
  try {
    const s = await statfs(path);
    const total = s.blocks * s.bsize;
    const free = s.bavail * s.bsize;
    return { total, used: total - free, share: total ? (total - free) / total : 0 };
  } catch {
    return null;
  }
}

export class Gauges {
  constructor(path = os.homedir()) {
    this.path = path;
    this.last = ticks();
  }
  async read() {
    const now = ticks();
    const cpu = cpuBetween(this.last, now);
    this.last = now;
    return { at: Date.now(), cpu: { share: cpu, cores: os.cpus().length, load: os.loadavg()[0] }, memory: memory(), disk: await disk(this.path) };
  }
}
