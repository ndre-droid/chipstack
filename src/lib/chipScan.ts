import type { Denomination } from '../types.ts';

/**
 * Counting stacks from a photo: everything about it that is not a picture.
 *
 * The photo count was built twice in August 2026 and thrown away, because a vision
 * model asked "how many chips?" about a whole photo is confidently wrong by two or
 * three. What is different here (measured in docs/superpowers/specs/2026-12-24-live-stacks.md):
 * the model never counts in the photo. It says where the stacks stand; the phone cuts
 * each one into a narrow enlarged strip with a ruler beside it; the model walks down
 * that strip from seam to seam, twice, on two different strips of the same stack. Two
 * equal answers are a count. Anything else is a question for the person holding the
 * phone, and never a quiet guess.
 *
 * Pure on purpose: the prompts, the voting and the hand-over can be tested without a
 * camera, a canvas or a network.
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
}

/** so many chips of one colour */
export interface Part {
  color: ScanColor;
  n: number;
}

/** one stack as a person sees it: what is in it, and whether to believe it */
export interface ScanStack {
  /** one entry per colour, from top to bottom */
  parts: Part[];
  sure: boolean;
  /** how many chips each look counted, for the "please check" line */
  votes: number[];
  /** what the doubt is about: the number, the colours, or the view of the stack */
  why?: 'votes' | 'colors' | 'view';
  /** what the other looks said instead, if they said something else */
  other: Part[][];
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
- color: the main colour, one of the set's colours
- clear: false if another stack or an object hides part of the front between top and bottom
Reply with only JSON like {"stacks":[{"top":[212,430],"bottom":[214,655],"width":88,"color":"red","clear":true}]}`;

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
  color: ScanColor;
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
    out.push({ top, bottom, width, color: isColor(s.color) && colors.includes(s.color) ? s.color : colors[0], clear: s.clear !== false });
  }
  return out;
}

/** one look at one strip */
export interface Look {
  n: number;
  /** the seams it lists are evenly spaced and there are as many as it says */
  even: boolean;
  parts: Part[];
}

/**
 * Check one strip's answer against itself.
 *
 * A model that miscounts almost always gives itself away: the seams it wrote down have
 * one gap twice as high as the rest, or there are not as many of them as its total says.
 * `seen` is the colour the stack had in the whole photo, for an answer without one.
 */
export function judge(answer: unknown, seen: ScanColor): Look | null {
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
    // colours that do not add up to the stack are worth nothing but the first name
    parts: parts.reduce((sum, p) => sum + p.n, 0) === n ? parts : [{ color: parts[0]?.color ?? seen, n }],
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

/** do two looks at the same stack agree? if not, somebody has to look a third time */
export const agree = (a: Look | null | undefined, b: Look | null | undefined) => !!a && !!b && sameChips(a.parts, b.parts);

/**
 * What all the looks at one stack come to.
 *
 * Sure means: the stack was in plain sight, exactly two looks were needed, both said
 * the same — number AND colours — and both were consistent in themselves. A third look
 * settles the number but never the doubt: that stack asks to be checked, and what the
 * others said is kept, because the money on the table may still decide (settleBySum).
 *
 * The colour has a third witness, the look at the whole photo that found the stack. It
 * is worth hearing: under a warm lamp an orange 50 and a black 100 can swap places on a
 * strip that shows nothing but the stack, and a wrong colour costs far more than a chip.
 */
export function settle(found: FoundStack, looks: (Look | null | undefined)[]): ScanStack {
  const seen = looks.filter((l): l is Look => !!l);
  if (!seen.length) return { parts: [{ color: found.color, n: 0 }], sure: false, votes: [], why: 'view', other: [] };
  const last = seen[seen.length - 1];
  const backed = (l: Look) => seen.filter((o) => agree(l, o)).length;
  const best = [...seen].sort((p, q) => backed(q) - backed(p) || Math.abs(p.n - last.n) - Math.abs(q.n - last.n))[0];
  const votes = seen.map((l) => l.n);
  const other = seen.reduce<Part[][]>(
    (list, l) => (sameChips(l.parts, best.parts) || list.some((o) => sameChips(o, l.parts)) ? list : [...list, l.parts]),
    [],
  );
  if (!best.parts.some((p) => p.color === found.color)) {
    const asSeen = [{ color: found.color, n: best.n }];
    if (best.parts.length === 1 && !other.some((o) => sameChips(o, asSeen))) other.push(asSeen);
    else if (!other.length) other.push(best.parts);
  }
  const sure = found.clear && seen.length === 2 && !other.length && seen.every((l) => l.even);
  const why = votes.some((v) => v !== best.n) ? 'votes' : other.length ? 'colors' : 'view';
  return { parts: best.parts, sure, votes, other, ...(sure ? {} : { why }) };
}

/* ------------------------------------------------------------- the check-sum -- */

/**
 * Let the money on the table settle what the camera could not.
 *
 * What everybody holds together is known to the cent: it is what was bought in. So when
 * every stack has been photographed, a stack the looks disagreed about can only be one
 * of the things they said, and usually just one of them makes the table add up. That is
 * a much stronger answer than a fourth look.
 *
 * Every stack comes with what is believed about it first and the alternatives after it;
 * one nobody doubted has no alternatives and is never touched. Returns which answer to
 * take for each stack (0: the first) if there is exactly one way to the right sum, and
 * null if there is none, or more than one.
 */
export function settleBySum(stacks: Part[][][], chips: ScanChip[], total: number): number[] | null {
  const worth = stacks.map((answers) => answers.map((parts) => unitsOf(parts, chips)));
  const gap = total - worth.reduce((sum, w) => sum + (w[0] ?? 0), 0);
  if (Math.abs(gap) < 1e-6) return stacks.map(() => 0);
  const open = worth.flatMap((w, i) => (w.length > 1 ? [i] : []));
  if (!open.length || open.length > 8) return null;
  const found: number[][] = [];
  const walk = (k: number, left: number, picked: number[]) => {
    if (found.length > 1) return;
    if (k === open.length) {
      if (Math.abs(left) < 1e-6) found.push(picked);
      return;
    }
    const i = open[k];
    worth[i].forEach((w, answer) => {
      const next = picked.slice();
      next[i] = answer;
      walk(k + 1, left - (w - worth[i][0]), next);
    });
  };
  walk(0, gap, stacks.map(() => 0));
  return found.length === 1 ? found[0] : null;
}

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
 * Out: the page can only be handed a plain `#name` (letters, digits, hyphens), so an
 * order looks like `#scan-100-w1r5c10-6000-…`: what a chip point is worth (in 1/10000),
 * the chips in play as a letter and a value, the points on the table, and the players'
 * names in base32.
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

export function packOrder(order: ScanOrder): string {
  const plain = (n: number) => String(Math.round(n * 1000) / 1000).replace('.', 'd');
  const chips = order.chips.map((c) => LETTER[c.color] + plain(c.value)).join('');
  const total = order.total !== null && order.total > 0 ? plain(order.total) : 0;
  return `#scan-${Math.round(order.unit * 10000)}-${chips}-${total}-${toBase32(order.names.map(scanName).join('\n'))}`;
}

export function readOrder(hash: string): ScanOrder | null {
  const m = /^#?scan-(\d{1,9})-((?:[a-z]\d+(?:d\d+)?)+)-(\d+(?:d\d+)?)-([a-z2-7]*)$/.exec(hash);
  if (!m) return null;
  const chips: ScanOrder['chips'] = [];
  for (const [, letter, value] of m[2].matchAll(/([a-z])(\d+(?:d\d+)?)/g)) {
    const color = BY_LETTER.get(letter);
    const worth = Number(value.replace('d', '.'));
    if (!color || !(worth > 0) || chips.some((c) => c.color === color)) return null;
    chips.push({ color, value: worth });
  }
  const total = Number(m[3].replace('d', '.'));
  const names = fromBase32(m[4]);
  const unit = Number(m[1]) / 10000;
  if (names === null || !(unit > 0)) return null;
  return { chips, unit, total: total > 0 ? total : null, names: names ? names.split('\n').slice(0, 24) : [] };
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
