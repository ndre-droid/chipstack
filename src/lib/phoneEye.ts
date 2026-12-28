import type { Seen } from './chipOdds.ts';
import type { FoundStack, ScanColor } from './chipScan.ts';
import { CELL, FINDER_COLORS, ground, readSights, strayChips, tintOf, withTop, type Finder, type Sight, type Sights } from './stackFinder.ts';
import { EYE, measure, type Pixels } from './seamEye.ts';

/**
 * One look at one player's stacks, with nothing but the phone.
 *
 *  1. The whole picture, small: where are stacks (lib/stackFinder)?
 *  2. The group in the middle, large enough to see every chip: once more, for where exactly
 *     they begin and end.
 *  3. The same piece in full detail: how many chips are they, and what does the edge of
 *     each one look like (lib/seamEye)? Which chips of the set that makes them is not asked
 *     here: it takes all of them together, and more than one look (lib/chipNames).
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
  /** From left to right. `rungs`: for every number in `seen.counts`, where the edges of its chips
      are then, 0 = top, 1 = table. `evidence` only if it was asked for: what spoke for each. */
  stacks: { found: FoundStack; seen: Seen; rungs: number[][]; evidence?: number[][] }[];
  /** the angle the table was seen at, in degrees */
  angle: number;
  /** stacks that are in the picture but do not belong to the group in the middle */
  others: number;
  /** how wide a stack is, as a share of the short side of the picture */
  size: number;
  /** What looks like chips beside or behind them and belongs to no stack that can be counted:
      how much of it (in stack widths squared), and its colour. */
  stray: { area: number; paint: number[] }[];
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

/**
 * How often the colour changes from top to bottom, plus one, as far as the network can tell:
 * every piece says what it looks like, and a change has to be worth it. It only helps with
 * the counting. A single chip of another colour is too thin to be seen here.
 */
export function colourRuns(votes: ArrayLike<number>[], allowed: number[], change = 3): { color: number; n: number }[] {
  if (!votes.length || !allowed.length) return [];
  let best = allowed.map((k) => votes[0][k]);
  const back: number[][] = [];
  for (let i = 1; i < votes.length; i++) {
    const top = best.reduce((k, v, j) => (v > best[k] ? j : k), 0);
    const from = best.map((v, j) => (best[top] - change > v ? top : j));
    best = allowed.map((k, j) => best[from[j]] - (from[j] === j ? 0 : change) + votes[i][k]);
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

/** the mean colour of these cells */
function meanOf({ data, width }: { data: ArrayLike<number>; width: number }, cells: [number, number][]): number[] {
  const sum = [0, 0, 0];
  for (const [x, y] of cells) {
    for (let i = 0; i < CELL * CELL; i++) {
      const p = ((y + Math.floor(i / CELL)) * width + x + (i % CELL)) * 4;
      for (let c = 0; c < 3; c++) sum[c] += data[p + c];
    }
  }
  return sum.map((v) => Math.round(v / Math.max(1, cells.length * CELL * CELL)));
}

/** as many numbers of chips as are worth remembering for a stack */
const MOST = 4;

export async function lookAt(
  frame: Frame,
  finder: Finder,
  { colors, focal, angle, breathe, explain }: {
    /** the chips of this set */
    colors: ScanColor[];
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
  const none: Taken = { stacks: [], angle: angle ?? 0, others: 0, size: 0, stray: [] };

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
  const allowed = colors.map((name) => FINDER_COLORS.indexOf(name));
  const runs = mine.map((s) => {
    const n = Math.max(1, Math.round(s.guess));
    return Math.max(1, colourRuns(Array.from({ length: n }, (_, i) => tintOf(sights, s, i / n, (i + 1) / n)), allowed).length);
  });
  const share = (p: [number, number]): [number, number] => [(p[0] / w2) * 1000, (p[1] / h2) * 1000];
  const measured = await measure(
    pixels,
    mine.map((s, i) => ({ top: share(s.top), bottom: share(s.bottom), width: (s.width / w2) * 1000, runs: runs[i] })),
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
    stray: strayChips(sights, theirs, from).map(({ area, cells }) => ({ area, paint: meanOf(close, cells) })),
    stacks: theirs.map((s) => {
      const { counts, angle: seen } = measured[mine.indexOf(s)];
      return {
        rungs: counts.slice(0, MOST).map((c) => c.rungs),
        ...(explain ? { evidence: counts.map((c) => c.evidence) } : {}),
        found: { top: whole(s.top), bottom: whole(s.bottom), width: ((s.width / w2) * (x1 - x0) * 1000) / W, clear: true },
        seen: {
          clear: true,
          steep: seen > STEEP,
          counts: counts.slice(0, explain ? undefined : MOST).map((c) => ({
            n: c.n,
            p: Math.round(c.p * 1e4) / 1e4,
            paint: c.paint.map((q) => q.map(Math.round)),
            votes: c.rungs.slice(1).map((to, i) => Array.from(tintOf(sights, s, c.rungs[i], to)).flatMap((_, k, all) => (k < allowed.length ? [Math.round(all[allowed[k]] * 100) / 100] : []))),
          })),
        },
      };
    }),
  };
}
