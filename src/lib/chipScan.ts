import type { Denomination } from '../types.ts';

/**
 * Counting stacks from a photo: everything about it that is not a picture.
 *
 * The photo count was built twice in August 2026 and thrown away, because a vision
 * model asked "how many chips?" about a whole photo is confidently wrong by two or
 * three. What is different here (measured in docs/superpowers/specs/2026-12-24-live-stacks.md):
 * everybody only does what they are good at.
 *
 *  - Claude sees the whole photo ONCE and says where the stacks stand and which colours
 *    they have. That is understanding a picture, and it hardly ever gets it wrong.
 *  - The phone measures how many chips each of them has (lib/seamEye).
 *  - The money on the table, known to the cent, checks the whole round (lib/chipOdds).
 *  - Only what is still open after that goes back to Claude: narrow enlarged strips with a
 *    ruler beside them, which it walks down from seam to seam.
 *
 * Pure on purpose: the prompts, the reading of answers and the hand-over can be tested
 * without a camera, a canvas or a network.
 */

/** Colour names a model and a person agree on. The hex is only for matching a set to them. */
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
 * The names go into the prompt ("the set has red, cyan, green…"), so two chips must
 * never share one — the closest pair is settled first and the runner-up takes the next
 * best name that is still free.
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

/* ------------------------------------------------------------------ prompts -- */

export const findPrompt = (colors: ScanColor[]) => `The photo shows one player's stacks of poker chips on a table. A chip is 39 mm wide and 3.3 mm thick with a plain coloured edge. The set has these colours: ${colors.join(', ')}.
Find every upright stack whose side can be seen, from left to right. A single chip lying flat counts as a stack of one. Ignore chips lying about in a heap, cards, glasses and hands.
Coordinates: x from 0 to 1000 across the image width, y from 0 to 1000 down the image height.
For every stack give
- top: [x,y] of the point on the FRONT RIM of the uppermost chip, where the flat top face ends and the side facing the camera begins, in the middle of the stack
- bottom: [x,y] of the point where the front of the LOWEST chip touches the table, in the middle of the stack
- width: width of the stack in the same x units
- colors: the colours of its chips from top to bottom, usually just one; a new entry wherever the colour changes
- n: how many chips you take it for. An estimate is enough, the stacks are measured afterwards; the points matter more
- clear: false if another stack or an object hides part of the front between top and bottom
Reply with only JSON like {"stacks":[{"top":[212,430],"bottom":[214,655],"width":88,"colors":["red"],"n":12,"clear":true}]}`;

/** `chipHeights`: how high one chip should be on each strip's ruler, from the stack's width. */
export const countPrompt = (chipHeights: number[], colors: ScanColor[]) => {
  const n = chipHeights.length;
  return `The image shows ${n} magnified vertical strip${n > 1 ? 's' : ''}, each cut from the front of a different stack of ceramic poker chips (3.3 mm thick, plain coloured edge). The number above a strip is its number. The ruler to the left of each strip runs from 0 at the top to 100 at the bottom.
From top to bottom a strip shows: maybe some background, then the flat top face of the uppermost chip (smooth, often lighter, sometimes a thin printed line), then the edges of the chips one under the other, then the table.
Between two chips there is a seam: a thin dark line, often with a thin bright line next to it. The chip edges are nearly equally high all the way down. Judging by the width of the stacks, one chip edge should be about this high in ruler units (within 15 %): ${chipHeights.map((h, i) => `strip ${i + 1}: ${h}`).join(', ')}.
For every strip, one at a time:
1. Find "top": where the edge of the uppermost chip begins, just below the top face. Find "bottom": where the lowest chip meets the table. The shadow on the table is not a chip.
2. Walk down and write down the ruler position of every seam.
3. Check the distances. One gap about twice as high as the others means you missed a seam. A gap about half as high means one line was only a reflection. Where the picture is too dark or blurred to show a seam, divide the distance from top to bottom by the expected height and set "sure" to false. Correct the list.
4. count = number of seams + 1. The top face is not an extra chip.
If a stack has chips of different colours, give the number for each colour from top to bottom. The colours are: ${colors.join(', ')}.
Reply with only JSON like {"strips":[{"nr":1,"top":11,"bottom":86.5,"seams":[19.4,27.8,36.1],"count":4,"colors":[{"color":"green","n":4}],"sure":true}]}`;
};

/* ------------------------------------------------------------------ answers -- */

/** where a stack stands in the photo, 0–1000 on both axes */
export interface FoundStack {
  top: [number, number];
  bottom: [number, number];
  width: number;
  /** from top to bottom, a new entry wherever the colour changes */
  colors: ScanColor[];
  /** what it was taken for at first sight */
  guess: number | null;
  clear: boolean;
}

const isColor = (c: unknown): c is ScanColor => typeof c === 'string' && c in SCAN_COLORS;
const point = (p: unknown): [number, number] | null =>
  Array.isArray(p) && p.length === 2 && p.every((v) => Number.isFinite(Number(v))) ? [Number(p[0]), Number(p[1])] : null;

/** The model's list of stacks, with everything unusable left out. */
export function readFound(answer: unknown, colors: ScanColor[]): FoundStack[] {
  const list = (answer as { stacks?: unknown[] } | null)?.stacks;
  if (!Array.isArray(list)) return [];
  const out: FoundStack[] = [];
  for (const raw of list.slice(0, 16)) {
    const s = raw as Record<string, unknown>;
    const top = point(s?.top);
    const bottom = point(s?.bottom);
    const width = Number(s?.width);
    if (!top || !bottom || !(width > 4) || width > 700 || bottom[1] < top[1]) continue;
    const named = (Array.isArray(s.colors) ? s.colors : [s.color]).filter((c): c is ScanColor => isColor(c) && colors.includes(c));
    const n = Math.round(Number(s.n));
    out.push({
      top, bottom, width,
      colors: named.length ? named.filter((c, i) => c !== named[i - 1]).slice(0, 6) : colors.slice(0, 1),
      guess: n >= 1 && n <= 60 ? n : null,
      clear: s.clear !== false,
    });
  }
  return out;
}

/** one look at one strip */
export interface Look {
  n: number;
  /** the seams it lists are evenly spaced and there are as many as it says */
  even: boolean;
  /** how many of each colour, from top to bottom; empty if it did not say anything usable */
  parts: Part[];
}

/**
 * Check one strip's answer against itself.
 *
 * A model that miscounts almost always gives itself away: the seams it wrote down have
 * one gap twice as high as the rest, or there are not as many of them as its total says.
 */
export function judge(answer: unknown): Look | null {
  const a = answer as Record<string, unknown> | null;
  if (!a || typeof a !== 'object') return null;
  const seams = (Array.isArray(a.seams) ? a.seams : []).map(Number).filter(Number.isFinite).sort((x, y) => x - y);
  const said = Math.round(Number(a.count));
  const n = Number.isFinite(said) && said >= 1 ? said : seams.length + 1;
  if (n > 60) return null;
  let even = true;
  const top = Number(a.top);
  const bottom = Number(a.bottom);
  if (seams.length >= 3 && bottom > top) {
    const edges = [top, ...seams, bottom];
    const gaps = edges.slice(1).map((v, i) => v - edges[i]);
    const mid = [...gaps].sort((x, y) => x - y)[Math.floor(gaps.length / 2)];
    even = gaps.every((g) => g > mid * 0.55 && g < mid * 1.6);
  }
  const parts = (Array.isArray(a.colors) ? a.colors : [])
    .map((c) => c as Record<string, unknown>)
    .filter((c) => isColor(c?.color) && Number(c.n) > 0)
    .map((c) => ({ color: c.color as ScanColor, n: Math.round(Number(c.n)) }));
  return {
    n,
    even: even && n === seams.length + 1 && a.sure !== false,
    // colours that do not add up to the stack say nothing about it
    parts: parts.reduce((sum, p) => sum + p.n, 0) === n ? parts : [],
  };
}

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

/* ------------------------------------------------------------------- the bill -- */

/** US dollars per million tokens, from platform.claude.com/docs/en/about-claude/pricing (Dec 2026). */
export const SCAN_MODELS = {
  'claude-opus-5-6': { name: 'Opus 5.6', in: 4, out: 20 },
  'claude-sonnet-5-6': { name: 'Sonnet 5.6', in: 2, out: 10 },
  'claude-haiku-5-5': { name: 'Haiku 5.5', in: 0.1, out: 0.5 },
} as const;
export type ScanModel = keyof typeof SCAN_MODELS;

/** What one answer cost, from the numbers the API sends back with it. */
export function costOf(model: ScanModel, usage: unknown): number {
  const u = (usage ?? {}) as Record<string, unknown>;
  const tokens = (k: string) => (Number.isFinite(Number(u[k])) ? Math.max(0, Number(u[k])) : 0);
  const price = SCAN_MODELS[model];
  return (tokens('input_tokens') * price.in + tokens('output_tokens') * price.out) / 1e6;
}

/* ---------------------------------------------------------------- hand-over -- */

/**
 * The way without an API key: the counting happens on a page inside Claude, on the
 * person's own plan, and the result comes back as a link.
 *
 * Out: the page can only be handed a plain `#name` (letters, digits, hyphens), and a short
 * one is the safer one, so an order looks like
 * `#scan-100-nash-24000-4000x6000-P-Nahuel-Flo`: what a chip point is worth (in 1/10000), the
 * chips in play (the usual set by name, any other as a letter and a value each), the points
 * on the table, what each player had the last time, and the players' names, in base32 if
 * one of them needs more than letters.
 * Back: `?scan=` on the web app, or `chipstack://scan/…` into the installed one.
 */
export interface ScanOrder {
  names: string[];
  /** value of each colour in play */
  chips: { color: ScanColor; value: number }[];
  /** what one chip point is worth in money */
  unit: number;
  /** what has to be on the table, in chip points, if it is known */
  total: number | null;
  /** the last known stack of every player, in chip points; 0 if there is none */
  before?: number[];
}
export interface ScanResult {
  name: string;
  stacks: Part[];
}

const LETTER: Record<ScanColor, string> = {
  white: 'w', red: 'r', cyan: 'c', blue: 'b', green: 'g', orange: 'o',
  yellow: 'y', brown: 'n', purple: 'p', pink: 'i', grey: 'e', black: 'k',
};
const BY_LETTER = new Map((Object.keys(LETTER) as ScanColor[]).map((c) => [LETTER[c], c]));
/** "r12k3": the chips of one stack or one player in as few letters as possible */
export const codeOf = (parts: Part[]) => parts.map((p) => LETTER[p.color] + p.n).join('');
/** one entry per colour, whatever the number of stacks they stood in */
export function byColor(parts: Part[]): Part[] {
  const sum = new Map<ScanColor, number>();
  for (const p of parts) if (p.n > 0) sum.set(p.color, (sum.get(p.color) ?? 0) + p.n);
  return [...sum].map(([color, n]) => ({ color, n }));
}
/** names are only there to be recognised again, so they may be short — and plain */
const NAME_MAX = 14;
export const scanName = (name: string) => [...name.replace(/[|\s]+/g, ' ').trim()].slice(0, NAME_MAX).join('');

const B32 = 'abcdefghijklmnopqrstuvwxyz234567';

export function toBase32(text: string): string {
  let bits = 0;
  let have = 0;
  let out = '';
  for (const byte of new TextEncoder().encode(text)) {
    bits = (bits << 8) | byte;
    have += 8;
    while (have >= 5) {
      have -= 5;
      out += B32[(bits >> have) & 31];
      bits &= (1 << have) - 1;
    }
  }
  return have ? out + B32[(bits << (5 - have)) & 31] : out;
}

export function fromBase32(text: string): string | null {
  let bits = 0;
  let have = 0;
  const bytes: number[] = [];
  for (const ch of text.toLowerCase()) {
    const v = B32.indexOf(ch);
    if (v < 0) return null;
    bits = (bits << 5) | v;
    have += 5;
    if (have >= 8) {
      have -= 8;
      bytes.push((bits >> have) & 255);
      bits &= (1 << have) - 1;
    }
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array(bytes));
  } catch {
    return null;
  }
}

/** the set on this table, SLOWPLAY Nash: what a page opened without an order starts with */
export const NASH: ScanOrder['chips'] = [
  { color: 'white', value: 1 }, { color: 'red', value: 5 }, { color: 'cyan', value: 10 }, { color: 'green', value: 25 }, { color: 'orange', value: 50 },
  { color: 'black', value: 100 }, { color: 'purple', value: 500 }, { color: 'yellow', value: 1000 }, { color: 'brown', value: 5000 },
];
/** longer than this and the last stacks stay at home: they are only a convenience */
const ORDER_MAX = 120;

export function packOrder(order: ScanOrder): string {
  const plain = (n: number) => String(Math.round(n * 1000) / 1000).replace('.', 'd');
  const all = (list: ScanOrder['chips']) => list.map((c) => LETTER[c.color] + plain(c.value)).join('');
  const chips = all(order.chips) === all(NASH) ? 'nash' : all(order.chips);
  const total = order.total !== null && order.total > 0 ? plain(order.total) : 0;
  const names = order.names.map(scanName);
  const who = names.every((n) => /^[A-Za-z0-9]+$/.test(n)) ? `P-${names.join('-')}` : `B-${toBase32(names.join('\n'))}`;
  const link = (before: string) => `#scan-${Math.round(order.unit * 10000)}-${chips}-${total}-${before}-${who}`;
  const full = link(order.before?.some((n) => n > 0) ? order.before.map((n) => plain(Math.max(0, n))).join('x') : '0');
  return full.length > ORDER_MAX ? link('0') : full;
}

export function readOrder(hash: string): ScanOrder | null {
  const m = /^#?scan-(\d{1,9})-(nash|(?:[a-z]\d+(?:d\d+)?)+)-(\d+(?:d\d+)?)-([\ddx]+)-(?:P-([A-Za-z0-9-]*)|B-([a-z2-7]*))$/.exec(hash);
  if (!m) return null;
  const chips: ScanOrder['chips'] = m[2] === 'nash' ? [...NASH] : [];
  if (!chips.length) {
    for (const [, letter, value] of m[2].matchAll(/([a-z])(\d+(?:d\d+)?)/g)) {
      const color = BY_LETTER.get(letter);
      const worth = Number(value.replace('d', '.'));
      if (!color || !(worth > 0) || chips.some((c) => c.color === color)) return null;
      chips.push({ color, value: worth });
    }
  }
  const total = Number(m[3].replace('d', '.'));
  const unit = Number(m[1]) / 10000;
  const names = m[5] !== undefined ? m[5].split('-').join('\n') : fromBase32(m[6]);
  if (names === null || !(unit > 0)) return null;
  const people = names ? names.split('\n').slice(0, 24) : [];
  const before = m[4].split('x').map((n) => Number(n.replace('d', '.')) || 0);
  return {
    chips, unit, total: total > 0 ? total : null, names: people,
    // one number per name, or they are not about these people
    ...(before.length === people.length && before.some((n) => n > 0) ? { before } : {}),
  };
}

/** the page's answer, as it travels in a link: a line per player, "Flo|r12k3" */
export function packResult(results: ScanResult[]): string {
  const lines = results.map((r) => `${scanName(r.name)}|${codeOf(r.stacks)}`);
  return `a${toBase32(lines.join('\n'))}`;
}

export function unpackResult(text: string): ScanResult[] | null {
  if (text[0]?.toLowerCase() !== 'a') return null; // another format, from a newer page
  const raw = fromBase32(text.slice(1));
  if (!raw) return null;
  const out: ScanResult[] = [];
  for (const line of raw.split('\n').slice(0, 24)) {
    const m = /^([^|]*)\|((?:[a-z]\d{1,3})*)$/.exec(line);
    if (!m) return null;
    const stacks: ScanResult['stacks'] = [];
    for (const [, letter, n] of m[2].matchAll(/([a-z])(\d+)/g)) {
      const color = BY_LETTER.get(letter);
      if (!color) return null;
      stacks.push({ color, n: Number(n) });
    }
    out.push({ name: scanName(m[1]), stacks });
  }
  return out;
}

/** Pull a result out of `https://…/chipstack/?scan=…` or `chipstack://scan/…`. */
export function parseScanLink(url: string): ScanResult[] | null {
  const m = /(?:[?&]scan=|chipstack:\/\/scan\/)([a-z2-7]+)/i.exec(url);
  return m ? unpackResult(m[1]) : null;
}

/** Match the names that came back to the people in the ledger; the seat is the tie-breaker. */
export function matchPlayers(results: ScanResult[], players: { id: string; name: string }[]): (string | null)[] {
  const norm = (s: string) => scanName(s).toLowerCase();
  const free = new Set(players.map((p) => p.id));
  const byName = results.map((r) => {
    const hit = players.find((p) => free.has(p.id) && norm(p.name) === norm(r.name));
    if (hit) free.delete(hit.id);
    return hit?.id ?? null;
  });
  return byName.map((id, i) => {
    if (id) return id;
    const seat = players[i];
    if (seat && free.has(seat.id)) {
      free.delete(seat.id);
      return seat.id;
    }
    return null;
  });
}
