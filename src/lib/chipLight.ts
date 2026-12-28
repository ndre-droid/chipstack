import type { Known } from './chipNames.ts';

/**
 * What the chips look like in tonight's light.
 *
 * lib/chipNames works out the lamp from the chips in the picture. Where there are only one or
 * two colours in it, that leaves something open, and nobody at the table has that problem,
 * because they have seen all the others. So what is certain is remembered: chips somebody has
 * named, and everything in a round that was right to the cent.
 */

/** so many of each colour are enough to compare with */
const EACH = 6;
/** closer than this, in shares of red, green and blue, is the same chip */
const TWIN = 0.018;
const share = (c: number[]) => c.map((v) => v / Math.max(1, c[0] + c[1] + c[2]));
const far = (a: number[], b: number[]) => {
  const [p, q] = [share(a), share(b)];
  return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) + 0.05 * Math.abs(Math.log((a[0] + a[1] + a[2] + 9) / (b[0] + b[1] + b[2] + 9)));
};

/** These are certain now. What was remembered as something else and looks the same was wrong. */
export function learn(memory: Known[], now: Known[]): Known[] {
  const left = memory.filter((m) => !now.some((n) => n.color !== m.color && far(n.paint, m.paint) < TWIN));
  const out: Known[] = [];
  for (const k of [...now, ...left]) {
    const same = out.filter((o) => o.color === k.color);
    if (same.length < EACH && !same.some((o) => far(o.paint, k.paint) < 0.003)) out.push(k);
  }
  return out;
}

const STORE = 'chipstack.scan.light';
/** another evening, another light */
const KEEP_MS = 10 * 3600_000;
let memory: Known[] | null = null;

export function remembered(): Known[] {
  if (memory) return memory;
  try {
    const saved = JSON.parse(localStorage.getItem(STORE) ?? 'null') as { at: number; v?: number; known: Known[] } | null;
    memory = saved?.v === 2 && Date.now() - saved.at < KEEP_MS && Array.isArray(saved.known) ? saved.known : [];
  } catch {
    memory = [];
  }
  return memory;
}
export function remember(now: Known[]) {
  if (!now.length) return;
  memory = learn(remembered(), now);
  try {
    localStorage.setItem(STORE, JSON.stringify({ at: Date.now(), v: 2, known: memory }));
  } catch {
    /* then only until the app is closed */
  }
}
/** Another room, another lamp: start from nothing. */
export function forgetLight() {
  memory = [];
  try {
    localStorage.removeItem(STORE);
  } catch {
    /* it is only a memory */
  }
}
