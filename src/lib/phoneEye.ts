import type { Seen } from './chipOdds.ts';
import type { FoundStack, ScanColor } from './chipScan.ts';
import { FINDER_COLORS, ground, readSights, strayChips, tintOf, withTop, type Finder, type Sight, type Sights } from './stackFinder.ts';
import { cutRuns, EYE, measure, type Pixels } from './seamEye.ts';

/**
 * One look at one player's stacks, with nothing but the phone.
 *
 *  1. The whole picture, small: where are stacks (lib/stackFinder)?
 *  2. The group in the middle, large enough to see every chip: once more, for where exactly
 *     they begin and end, and in which colours.
 *  3. The same piece in full detail: how many chips are they (lib/seamEye)?
 *
 * Nothing is remembered from one look to the next; that is lib/liveCount's job. No canvas
 * here either: `Frame` hands out pieces of the picture, from a canvas in a worker or from
 * an array in a test.
 */
export interface Frame {
  width: number;
  height: number;
  /** a piece of the picture, scaled to `toW` × `toH`, as RGBA */
  grab: (x: number, y: number, w: number, h: number, toW: number, toH: number) => { data: ArrayLike<number>; width: number; height: number };
}

export interface Taken {
  /** from left to right; `evidence` only if it was asked for: what spoke for each number */
  stacks: { found: FoundStack; seen: Seen; rungs: number[]; evidence?: number[][] }[];
  /** the angle the table was seen at, in degrees */
  angle: number;
  /** stacks that are in the picture but do not belong to the group in the middle */
  others: number;
  /** how wide a stack is, as a share of the short side of the picture */
  size: number;
  /** chips beside or behind them that belong to no stack that can be counted, in stack
      widths squared */
  stray: number;
}

/** pixels the network gets to see: about 288 × 512 */
const LOOK = 147_456;
const LOOK_MOST = 230_000;
/** a stack wider than this is hard to take in at one glance */
const LARGE = 92;
/** how wide a stack should be for the second, closer look */
const CLOSE = 66;
/** and how wide at most for counting: a chip is seventeen pixels high then */
const DETAIL = 200;
/** seen from higher up than this, the top face gets in the way of counting */
const STEEP = 33;

const even = (v: number) => Math.max(64, Math.round(v / 32) * 32);
const middle = (s: Sight): [number, number] => [(s.top[0] + s.bottom[0]) / 2, (s.top[1] + s.bottom[1]) / 2];
const alike = (a: number, b: number, k = 1.65) => a < b * k && b < a * k;

/** The stacks that belong together, around the one that is meant. */
export function group(all: Sight[], w: number, h: number): Sight[] {
  if (!all.length) return [];
  const reach = 0.33 * Math.hypot(w, h);
  const wanted = (s: Sight) => {
    const [x, y] = middle(s);
    return s.p * s.width * Math.exp(-((x - w / 2) ** 2 + (y - h / 2) ** 2) / reach ** 2);
  };
  const first = all.reduce((a, b) => (wanted(b) > wanted(a) ? b : a));
  const mine = [first];
  for (let grown = true; grown;) {
    grown = false;
    for (const s of all) {
      if (mine.includes(s) || !alike(s.width, first.width)) continue;
      if (mine.some((m) => Math.hypot(m.bottom[0] - s.bottom[0], (m.bottom[1] - s.bottom[1]) * 1.4) < 2.6 * Math.max(m.width, s.width))) {
        mine.push(s);
        grown = true;
      }
    }
  }
  return mine;
}

/** Without the pot in the middle of the table, and the stacks on its other side. */
function inFront(stacks: Sight[], angle: number): Sight[] {
  const { depth, least } = ground(stacks, angle);
  return stacks.filter((s) => depth(s.bottom) >= least);
}

const NONE = -1e9;
/** The likeliest way through a stack: `stay` and `change` are what it costs to keep the
    colour of the chip above or to take another one. */
function likeliest(votes: ArrayLike<number>[], allowed: number[], odds: number[], step: (i: number) => { stay: number; change: number }): { color: number; n: number }[] {
  if (!votes.length || !allowed.length) return [];
  const prior = odds.map((o) => Math.log(Math.max(1e-4, o)));
  let best = allowed.map((k, j) => votes[0][k] + prior[j]);
  const back: number[][] = [];
  for (let i = 1; i < votes.length; i++) {
    const { stay, change } = step(i);
    let first = 0;
    for (let j = 1; j < best.length; j++) if (best[j] > best[first]) first = j;
    let second = -1;
    for (let j = 0; j < best.length; j++) if (j !== first && (second < 0 || best[j] > best[second])) second = j;
    const from: number[] = [];
    best = allowed.map((k, j) => {
      const other = j === first ? second : first;
      const same = best[j] + stay;
      const moved = other < 0 ? NONE : best[other] + change + prior[j];
      from.push(moved > same ? other : j);
      return Math.max(same, moved) + votes[i][k];
    });
    back.push(from);
  }
  let j = best.reduce((k, v, i) => (v > best[k] ? i : k), 0);
  const path = [j];
  for (let i = back.length - 1; i >= 0; i--) path.unshift((j = back[i][j]));
  const runs: { color: number; n: number }[] = [];
  for (const k of path) {
    const last = runs[runs.length - 1];
    if (last?.color === allowed[k]) last.n++;
    else runs.push({ color: allowed[k], n: 1 });
  }
  return runs;
}

/**
 * The colours of a stack from top to bottom, as long as nobody knows yet where one chip
 * ends and the next begins: every piece says what it looks like, and a change of colour has
 * to be worth it.
 */
export const colourRuns = (votes: ArrayLike<number>[], allowed: number[], odds = allowed.map(() => 1), change = 3) =>
  likeliest(votes, allowed, odds, () => ({ stay: 0, change: -change }));

/** A visible difference between two neighbouring chips, as evidence for two colours; fitted
    on 18,000 pairs of chips (docs/live-stacks/finder). */
const BORDER = { base: -5, slope: 12 };
const VOTE = 1.5;
/**
 * The same once the chips are known one by one. The network sees colours well but not
 * sharply: a single purple chip on a black stack takes on the black of its neighbours. The
 * picture itself shows without a doubt THAT the chip on top is another one. So the pixels
 * say where a colour changes, and the network says into what.
 */
export function chipLine(votes: ArrayLike<number>[], pixels: number[][], allowed: number[], odds = allowed.map(() => 1)) {
  const loud = votes.map((v) => Array.from(v, (x) => x * VOTE));
  const others = Math.log(Math.max(1, allowed.length - 1));
  return likeliest(loud, allowed, odds, (i) => {
    const far = Math.min(1, Math.hypot(...pixels[i].map((x, c) => x - pixels[i - 1][c])));
    const z = BORDER.base + BORDER.slope * far;
    return { stay: -Math.log1p(Math.exp(z)), change: -Math.log1p(Math.exp(-z)) - others };
  });
}

/** What the colours could be instead, with how likely each line-up is. */
function lineUps(votes: Float64Array[], allowed: number[], chance: number[]): { colors: ScanColor[]; p: number }[] {
  let ways: { colors: number[]; p: number }[] = [{ colors: [], p: 1 }];
  for (const v of votes) {
    // neighbouring spots see the same thing: thirty of them are not thirty witnesses
    const most = Math.max(...allowed.map((k) => v[k]));
    const odds = allowed.map((k, i) => ({ k, p: chance[i] * Math.exp((v[k] - most) * 2) }));
    const sum = odds.reduce((s, o) => s + o.p, 0);
    ways = ways
      .flatMap((w) => odds.filter((o) => o.k !== w.colors[w.colors.length - 1] && o.p / sum > 0.004).map((o) => ({ colors: [...w.colors, o.k], p: (w.p * o.p) / sum })))
      .sort((a, b) => b.p - a.p)
      .slice(0, 6);
  }
  const all = ways.reduce((s, w) => s + w.p, 0);
  return ways.map((w) => ({ colors: w.colors.map((k) => FINDER_COLORS[k]), p: w.p / all }));
}

export async function lookAt(
  frame: Frame,
  finder: Finder,
  { colors, odds, focal, angle, breathe, explain }: {
    /** the chips of this set */
    colors: ScanColor[];
    /** how likely each of them is to be on the table (lib/chipsTonight) */
    odds?: number[];
    /** in pixels of the picture */
    focal: number;
    /** what the last look at the same table said: saves most of the work */
    angle?: number;
    breathe?: () => Promise<void>;
    /** say what the counts are made of (docs/live-stacks/finder/fitdump.ts) */
    explain?: boolean;
  },
): Promise<Taken> {
  const { width: W, height: H } = frame;
  const none: Taken = { stacks: [], angle: angle ?? 0, others: 0, size: 0, stray: 0 };

  // 1. the whole picture
  const k = Math.sqrt(LOOK / (W * H));
  const w1 = even(W * k);
  const h1 = even(H * k);
  const small = frame.grab(0, 0, W, H, w1, h1);
  let seen1 = readSights(finder.look(small.data, w1, h1));
  const surest = (list: Sight[]) => Math.max(0, ...list.map((s) => s.p));
  if (surest(seen1) < 0.5 || seen1.some((s) => s.width > LARGE)) {
    // very close: what fills the picture is not seen as a stack any more. Half the size does.
    const w0 = even(w1 / 2);
    const h0 = even(h1 / 2);
    const less = readSights(finder.look(frame.grab(0, 0, W, H, w0, h0).data, w0, h0));
    const [kx, ky] = [w1 / w0, h1 / h0];
    if (surest(less) > surest(seen1)) {
      seen1 = less.map((s) => ({ ...s, top: [s.top[0] * kx, s.top[1] * ky], bottom: [s.bottom[0] * kx, s.bottom[1] * ky], width: s.width * kx }));
    }
  }
  const near = group(seen1, w1, h1);
  if (!near.length) return none;
  await breathe?.();

  // 2. the group, closer
  const sx = W / w1;
  const sy = H / h1;
  const wide = near.map((s) => s.width * sx).sort((a, b) => a - b)[near.length >> 1];
  const x0 = Math.max(0, Math.floor(Math.min(...near.map((s) => Math.min(s.top[0], s.bottom[0]) * sx)) - wide * 1.15));
  const x1 = Math.min(W, Math.ceil(Math.max(...near.map((s) => Math.max(s.top[0], s.bottom[0]) * sx)) + wide * 1.15));
  const y0 = Math.max(0, Math.floor(Math.min(...near.map((s) => s.top[1] * sy)) - wide * 0.85));
  const y1 = Math.min(H, Math.ceil(Math.max(...near.map((s) => s.bottom[1] * sy)) + wide * 0.55));
  let c = CLOSE / wide;
  c = Math.min(c, Math.sqrt(LOOK_MOST / ((x1 - x0) * (y1 - y0))));
  const w2 = even((x1 - x0) * c);
  const h2 = even((y1 - y0) * c);
  const close = frame.grab(x0, y0, x1 - x0, y1 - y0, w2, h2);
  const sights: Sights = finder.look(close.data, w2, h2);
  const usual = (wide * w2) / (x1 - x0);
  const close2 = readSights(sights, 0.35).filter((s) => alike(s.width, usual, 1.5)).map((s) => withTop(sights, s)).sort((a, b) => a.bottom[0] - b.bottom[0]);
  // with the angle known from the last look, what stands further back is not even measured
  const mine = angle === undefined ? close2 : inFront(close2, angle);
  if (!mine.length) return { ...none, others: seen1.length };
  await breathe?.();

  // 3. in full detail
  const d = Math.min(1, DETAIL / wide);
  const w3 = Math.round((x1 - x0) * d);
  const h3 = Math.round((y1 - y0) * d);
  const detail = frame.grab(x0, y0, x1 - x0, y1 - y0, w3, h3);
  const pixels: Pixels = {
    width: w3,
    height: h3,
    get: (x, y, w, h) => {
      const out = new Uint8ClampedArray(w * h * 4);
      for (let r = 0; r < h; r++) {
        const from = ((y + r) * w3 + x) * 4;
        if (y + r < h3) for (let i = 0; i < Math.min(w, w3 - x) * 4; i++) out[r * w * 4 + i] = detail.data[from + i];
      }
      return { data: out, width: w, height: h };
    },
  };
  const allowed = FINDER_COLORS.map((name, i) => (colors.includes(name) ? i : -1)).filter((i) => i >= 0);
  const chance = allowed.map((k) => odds?.[colors.indexOf(FINDER_COLORS[k])] ?? 1);
  const first = mine.map((s) => {
    const n = Math.max(1, Math.round(s.guess));
    return colourRuns(Array.from({ length: n }, (_, i) => tintOf(sights, s, i / n, (i + 1) / n)), allowed, chance);
  });
  const share = (p: [number, number]): [number, number] => [(p[0] / w2) * 1000, (p[1] / h2) * 1000];
  const measured = await measure(
    pixels,
    mine.map((s, i) => ({ top: share(s.top), bottom: share(s.bottom), width: (s.width / w2) * 1000, runs: first[i].length })),
    focal * d,
    breathe,
    angle,
    EYE,
  );

  const whole = (p: [number, number]): [number, number] => [
    ((x0 + (p[0] / w2) * (x1 - x0)) / W) * 1000,
    ((y0 + (p[1] / h2) * (y1 - y0)) / H) * 1000,
  ];
  const from = measured.map((m) => m.angle).sort((a, b) => a - b)[measured.length >> 1];
  const theirs = inFront(mine, from);
  return {
    angle: from,
    others: seen1.length - near.length + close2.length - theirs.length,
    size: wide / Math.min(W, H),
    stray: strayChips(sights, theirs, from).area,
    stacks: theirs.map((s) => {
      const i = mine.indexOf(s);
      const best = measured[i].counts[0];
      // with the edges known, every chip can be asked, and then every run of one colour as a whole
      const line = best
        ? chipLine(best.rungs.slice(1).map((to, k) => tintOf(sights, s, Math.max(0, best.rungs[k]), Math.min(1, to))), best.chips, allowed, chance)
        : first[i];
      const runs = line.map((r) => r.n);
      const all = runs.reduce((a, b) => a + b, 0);
      let at = 0;
      const votes = runs.map((n) => {
        const from = best ? best.rungs[at] : at / all;
        at += n;
        const to = best ? best.rungs[at] : at / all;
        return tintOf(sights, s, Math.max(0, from), Math.min(1, to));
      });
      const tints = lineUps(votes, allowed, chance);
      at = 0;
      const tones = best && runs.map((n) => {
        const those = best.chips.slice(at, (at += n));
        return [0, 1, 2].map((c) => Math.round((those.reduce((t, x) => t + x[c], 0) / those.length) * 1000) / 1000);
      });
      const names = tints[0]?.colors ?? [];
      return {
        rungs: best?.rungs ?? [],
        ...(explain ? { evidence: measured[i].counts.map((c) => c.evidence) } : {}),
        found: {
          top: whole(s.top), bottom: whole(s.bottom), width: ((s.width / w2) * (x1 - x0) * 1000) / W,
          colors: names, guess: best?.n ?? Math.round(s.guess), clear: true,
        },
        seen: {
          colors: names,
          tints,
          ...(tones ? { tones } : {}),
          guess: null,
          clear: true,
          steep: measured[i].angle > STEEP,
          hidden: false,
          counts: measured[i].counts.map((c, k) => ({ n: c.n, p: Math.round(c.p * 1e4) / 1e4, runs: k ? cutRuns(c.chips, runs.length).runs : runs })),
          looks: [],
        },
      };
    }),
  };
}
