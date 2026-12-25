import type { ScanColor } from './chipScan.ts';

/**
 * What the chips look like in tonight's light.
 *
 * Under a warm lamp a red chip and a brown one are hard to tell apart for somebody who sees
 * one of them for the first time. Nobody at the table has that problem, because they have
 * both in front of them. So as soon as one stack is known for certain, it is what the next
 * ones are held against. On rendered tables that takes the colours of a single look from
 * 80 % to 97 % (532 stacks that had another one of their colour in the picture).
 *
 * What is compared is the hue and not the brightness: a stack in the shadow of a hand is
 * darker, but it does not turn from orange to brown.
 */
export interface Known {
  color: ScanColor;
  /** red, green and blue of the edge, as shares that add up to three (lib/seamEye) */
  tone: number[];
  /** how certain that is; 1 if somebody has said so, or the money */
  p?: number;
}
export interface LineUp {
  colors: ScanColor[];
  p: number;
}

/** ln odds that two chips so far apart have the same colour; fitted on 5,600 pairs */
const SAME = { at: 4, per: 20, most: 3.5, least: -4 };
const far = (a: number[], b: number[]) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
/** closer than this is the same chip */
const TWIN = 0.1;
/** so many of each colour are enough to compare with */
const EACH = 4;

/** The same line-ups, held against chips whose colour is known. */
export function inThisLight(tints: LineUp[], tones: number[][] | undefined, known: Known[]): LineUp[] {
  if (!tones?.length || !known.length || !tints.length) return tints;
  const says = (color: ScanColor, tone: number[]) => {
    let most = -Infinity;
    for (const { color: c, tone: other, p = 1 } of known) {
      if (c !== color) continue;
      const alike = Math.max(SAME.least, Math.min(SAME.most, SAME.at - SAME.per * far(other, tone)));
      // if it is not what it is taken for, it says nothing
      most = Math.max(most, Math.log(p * Math.exp(alike) + 1 - p));
    }
    return most === -Infinity ? 0 : most;
  };
  const score = tints.map((t) => Math.log(t.p + 1e-9) + (t.colors.length === tones.length ? t.colors.reduce((s, c, i) => s + says(c, tones[i]), 0) : 0));
  const most = Math.max(...score);
  const sum = score.reduce((s, x) => s + Math.exp(x - most), 0);
  return tints.map((t, i) => ({ colors: t.colors, p: Math.exp(score[i] - most) / sum })).sort((a, b) => b.p - a.p);
}

/** These are certain now. What was remembered as something else and looks the same was wrong. */
export function learn(memory: Known[], now: Known[]): Known[] {
  const left = memory.filter((m) => !now.some((n) => n.color !== m.color && far(n.tone, m.tone) < TWIN));
  const out: Known[] = [];
  for (const k of [...now, ...left]) {
    const same = out.filter((o) => o.color === k.color);
    if (same.length < EACH && !same.some((o) => far(o.tone, k.tone) < 0.01)) out.push(k);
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
    const saved = JSON.parse(localStorage.getItem(STORE) ?? 'null') as { at: number; known: Known[] } | null;
    memory = saved && Date.now() - saved.at < KEEP_MS && Array.isArray(saved.known) ? saved.known : [];
  } catch {
    memory = [];
  }
  return memory;
}
export function remember(now: Known[]) {
  if (!now.length) return;
  memory = learn(remembered(), now);
  try {
    localStorage.setItem(STORE, JSON.stringify({ at: Date.now(), known: memory }));
  } catch {
    /* then only until the app is closed */
  }
}
