import type { Denomination } from '../types.ts';

/**
 * Counting stacks with the camera: the words everybody uses for it.
 *
 * Which colours there are, what a set looks like in them, what a pile is worth, and what an
 * amount would be in chips. How the counting is done is in lib/phoneEye (one look), lib/seamEye
 * (how many), lib/chipNames (which ones), lib/liveCount (many looks) and lib/chipOdds (the money).
 *
 * Pure on purpose: no camera, no canvas.
 */

/** Colour names everybody agrees on. The hex is only for matching a set to them. */
export const SCAN_COLORS = {
  white: '#ece4d0',
  red: '#c0392b',
  cyan: '#31b6c9',
  blue: '#2f6fd0',
  green: '#2e9e52',
  orange: '#e0782b',
  yellow: '#e4b41f',
  brown: '#9a5228',
  purple: '#7a3d9c',
  pink: '#d4679a',
  grey: '#8a8f98',
  black: '#0c0c10',
} as const;
export type ScanColor = keyof typeof SCAN_COLORS;

export interface ScanChip {
  color: ScanColor;
  value: number;
  /** the denomination it stands for */
  id: string;
  hex: string;
  /** how likely this colour is to be on the table at all (lib/chipsTonight); 1 if nobody said */
  odds?: number;
}

/** so many chips of one colour */
export interface Part {
  color: ScanColor;
  n: number;
}

/* ------------------------------------------------------------------ colours -- */

function lab(hex: string): [number, number, number] {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  const n = m ? parseInt(m[1], 16) : 0x808080;
  const lin = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  const x = (0.4124 * lin[0] + 0.3576 * lin[1] + 0.1805 * lin[2]) / 0.95047;
  const y = 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
  const z = (0.0193 * lin[0] + 0.1192 * lin[1] + 0.9505 * lin[2]) / 1.08883;
  const f = (v: number) => (v > 0.008856 ? Math.cbrt(v) : 7.787 * v + 16 / 116);
  return [116 * f(y) - 16, 500 * (f(x) - f(y)), 200 * (f(y) - f(z))];
}

/** hue matters more than brightness: a chip edge is in shadow half of the time */
const distance = (a: string, b: string) => {
  const p = lab(a);
  const q = lab(b);
  return Math.hypot((p[0] - q[0]) * 0.6, p[1] - q[1], p[2] - q[2]);
};

/**
 * Give every chip in play a colour name of its own.
 *
 * Two chips must never share one: the closest pair is settled first and the runner-up
 * takes the next best name that is still free.
 */
export function scanChips(denominations: Denomination[]): ScanChip[] {
  const chips = denominations.filter((d) => d.enabled && d.value > 0);
  const names = Object.keys(SCAN_COLORS) as ScanColor[];
  const pairs = chips
    .flatMap((d) => names.map((c) => ({ d, c, far: distance(d.color, SCAN_COLORS[c]) })))
    .sort((a, b) => a.far - b.far);
  const got = new Map<string, ScanColor>();
  const used = new Set<ScanColor>();
  for (const { d, c } of pairs) {
    if (got.has(d.id) || used.has(c)) continue;
    got.set(d.id, c);
    used.add(c);
  }
  return chips
    .filter((d) => got.has(d.id))
    .map((d) => ({ color: got.get(d.id)!, value: d.value, id: d.id, hex: d.color }))
    .sort((a, b) => a.value - b.value);
}

export function unitsOf(parts: Part[], chips: ScanChip[]): number {
  const worth = new Map(chips.map((c) => [c.color, c.value]));
  return parts.reduce((sum, p) => sum + Math.max(0, p.n) * (worth.get(p.color) ?? 0), 0);
}

/** The same by value, small ones first: what the 3D table draws (lib/chipPiles). */
export function valuesOf(parts: Part[], chips: ScanChip[]): { value: number; n: number }[] {
  const n = new Map<number, number>();
  for (const p of parts) {
    const value = chips.find((c) => c.color === p.color)?.value;
    if (value && p.n > 0) n.set(value, (n.get(value) ?? 0) + p.n);
  }
  return [...n].map(([value, k]) => ({ value, n: k })).sort((a, b) => a.value - b.value);
}

/** The chips of a stack as one entry per colour, in the order of `chips` (the set). */
export function tally(line: ScanColor[], chips: ScanChip[]): Part[] {
  const sum = new Map<ScanColor, number>();
  for (const c of line) sum.set(c, (sum.get(c) ?? 0) + 1);
  const place = (c: ScanColor) => chips.findIndex((x) => x.color === c);
  return [...sum].map(([color, n]) => ({ color, n })).sort((x, y) => place(x.color) - place(y.color));
}

/** where a stack stands in the picture, 0–1000 on both axes */
export interface FoundStack {
  /** the front edge of the top chip, in the middle */
  top: [number, number];
  /** where the stack meets the table, in front */
  bottom: [number, number];
  width: number;
  /** nothing hides a part of it */
  clear: boolean;
}
/** Where the edges of its chips are if they are `n`, 0 = top, 1 = table: as they were measured for
    that number, or else evenly spread. For no number at all it is what was thought likeliest. */
export const rungsOf = (measured: number[][], n: number): number[] =>
  (n ? measured.find((r) => r.length === n + 1) ?? Array.from({ length: n + 1 }, (_, i) => i / n) : measured[0] ?? []);

/** the same chips, whatever their order in the stack */
export const sameChips = (a: Part[], b: Part[]) => {
  const key = (parts: Part[]) => {
    const sum = new Map<string, number>();
    for (const p of parts) sum.set(p.color, (sum.get(p.color) ?? 0) + p.n);
    return [...sum].sort((x, y) => (x[0] < y[0] ? -1 : 1)).join('|');
  };
  return key(a) === key(b);
};

/** A gap that is exactly one, two or three chips of one colour says where to look. */
export function chipsForGap(gap: number, chips: ScanChip[]): { chip: ScanChip; n: number } | null {
  const size = Math.abs(gap);
  if (!(size > 0)) return null;
  for (const n of [1, 2, 3]) {
    const chip = chips.find((c) => Math.abs(c.value * n - size) < 1e-6);
    if (chip) return { chip, n };
  }
  return null;
}

/** An amount in as few chips as possible; null if these chips cannot make it exactly. */
export function chipsFor(units: number, chips: ScanChip[]): Part[] | null {
  let left = Math.round(units * 1000);
  const parts: Part[] = [];
  for (const c of [...chips].sort((a, b) => b.value - a.value)) {
    const worth = Math.round(c.value * 1000);
    const n = worth > 0 ? Math.floor(left / worth) : 0;
    if (!n) continue;
    parts.push({ color: c.color, n });
    left -= n * worth;
  }
  return left === 0 ? parts : null;
}
