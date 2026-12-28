/**
 * Counting the chips of a stack without asking anybody.
 *
 * Where the stacks stand is said by somebody else, the phone's own network (lib/stackFinder).
 * How MANY chips there are, and what colour each of them has, is a measurement and not a
 * question of understanding, and a phone can do it in the time it takes to blink:
 *
 *  1. Cut the stack out upright, and undo the perspective. Seen from above, every seam
 *     between two chips is an arc; bend the picture until the arcs are level and the
 *     seams of a whole stack line up like the rungs of a ladder. How far it had to be
 *     bent IS the angle the photo was taken at, and with the angle the height of one
 *     chip follows from the width of the stack.
 *  2. Try every number of chips: where would the seams have to be, and is there one?
 *     (dynamic programming over the spacing, so a crooked stack is allowed to be crooked)
 *  3. Weigh what speaks for the best few numbers against each other. The weights were
 *     fitted on rendered photos with known stacks, blurred, darkened and with the mistakes
 *     in the positions that whoever pointed at them usually makes (`Habits`).
 *
 * It does not have to be right every time. It says how sure it is, and the money on the
 * table is a check on the whole round — see lib/scanSession.ts. Measured in
 * docs/superpowers/specs/2026-12-25-phone-counts-alone.md and 2026-12-28-mixed-stacks.md.
 *
 * Pure: numbers in, numbers out, no canvas.
 */

/** 39 mm wide, 3.3 mm high */
const RATIO = 11.8;
/** rows per chip in the upright copy — "per chip" as high as it would look dead level */
const V = 14;
/** columns across the middle 80 % of the stack, judged in groups of five */
const COLS = 35;
const GROUPS = 7;
/** how many chips of table and background are looked at above and below */
const MARGIN = 2.4;
const EDGE = Math.floor(MARGIN * V);
/** sagitta of a level rim, in chips, for sin(angle) = 1 */
const BEND = RATIO / 2 / 0.95;
/** focal length of a phone's main camera, as a share of the long side of its photo */
export const FOCAL = 0.72;

const rad = (deg: number) => (deg * Math.PI) / 180;
const ANGLES = Array.from({ length: 24 }, (_, i) => rad(i * 2));
const SLOPES = [-0.6, -0.4, -0.2, 0, 0.2, 0.4, 0.6];
/** a photo taken as it is, or with the zoom at two or three */
const ZOOMS = [1, 0.4];
/** how far a chip may differ from the 39 × 3.3 mm it is supposed to be */
const HEIGHTS = Array.from({ length: 13 }, (_, i) => 0.88 + i * 0.02);
const Q = Float64Array.from({ length: COLS }, (_, j) => 2 * (-0.4 + (0.8 * j) / (COLS - 1)));
const BOW = Q.map((q) => 1 - Math.sqrt(Math.max(0, 1 - q * q)));

/** anything that can hand out the pixels (RGBA) of a rectangle */
export interface Pixels {
  width: number;
  height: number;
  get: (x: number, y: number, w: number, h: number) => { data: ArrayLike<number>; width: number; height: number };
}
/** where a stack stands, 0–1000 on both axes, and what has been said about it */
export interface Spot {
  top: [number, number];
  bottom: [number, number];
  width: number;
  /** how many chips it was taken for */
  guess?: number;
  /** how many times the colour changes from top to bottom, plus one */
  runs?: number;
}
export interface Count {
  n: number;
  /** how likely, among the numbers that came into question */
  p: number;
  /** how many chips each of the colours has, from top to bottom */
  runs: number[];
  /** where the edges of the chips are, from 0 at the upper point to 1 at the lower one */
  rungs: number[];
  /** what spoke for this number, in the order of the weights: for whoever fits them */
  evidence: number[];
  /** the colour of every chip from top to bottom, hue first: see `hueFirst` */
  chips: number[][];
  /** the same as red, green and blue, 0–255 */
  paint: number[][];
}
export interface Measured {
  /** best first */
  counts: Count[];
  /** angle the stack was seen at, in degrees; above 32 the top face gets in the way */
  angle: number;
}

/** rows × columns × RGB */
interface Patch {
  a: Float32Array;
  rows: number;
  /** height of the stack between the two points, in level chips */
  chips: number;
  /** height of one chip over the distance to it: how strong the perspective is */
  near: number;
}

/* ------------------------------------------------------------ 1. upright -- */

function cut(photo: Pixels, s: Spot, focal: number): Patch {
  const W = photo.width;
  const H = photo.height;
  const ax = (s.top[0] / 1000) * W;
  const ay = (s.top[1] / 1000) * H;
  const w = (s.width / 1000) * W;
  const t = (w / RATIO) * 0.95;
  let dx = (s.bottom[0] / 1000) * W - ax;
  let dy = (s.bottom[1] / 1000) * H - ay;
  let len = Math.hypot(dx, dy);
  if (len < 2) {
    dx = 0;
    dy = len = t;
  }
  const ux = dx / len;
  const uy = dy / len;
  const rows = Math.round((len / t + 2 * MARGIN) * V);

  // only the piece of the photo that is needed
  const at = (row: number, q: number): [number, number] => {
    const v = (row / V - MARGIN) * t;
    const c = q * w;
    return [ax + ux * v + uy * c, ay + uy * v - ux * c];
  };
  const corners = [at(-1, -0.45), at(-1, 0.45), at(rows, -0.45), at(rows, 0.45)];
  const clampX = (x: number) => Math.min(W, Math.max(0, x));
  const clampY = (y: number) => Math.min(H, Math.max(0, y));
  const x0 = Math.floor(clampX(Math.min(...corners.map((c) => c[0])) - 2));
  const x1 = Math.ceil(clampX(Math.max(...corners.map((c) => c[0])) + 3));
  const y0 = Math.floor(clampY(Math.min(...corners.map((c) => c[1])) - 2));
  const y1 = Math.ceil(clampY(Math.max(...corners.map((c) => c[1])) + 3));
  const box = photo.get(x0, y0, Math.max(2, x1 - x0), Math.max(2, y1 - y0));
  const px = box.data;
  const bw = box.width;
  const bh = box.height;

  const a = new Float32Array(rows * COLS * 3);
  const step = 0.8 / (COLS - 1);
  for (let y = 0; y < rows; y++) {
    for (let j = 0; j < COLS; j++) {
      const o = (y * COLS + j) * 3;
      // every cell is the mean of four points, or a grain of the print would count as an edge
      for (let k = 0; k < 4; k++) {
        const [X, Y] = at(y + (k & 1 ? 0.25 : -0.25), -0.4 + step * (j + (k & 2 ? 0.25 : -0.25)));
        const gx = Math.min(bw - 1.001, Math.max(0, X - x0));
        const gy = Math.min(bh - 1.001, Math.max(0, Y - y0));
        const ix = Math.floor(gx);
        const iy = Math.floor(gy);
        const fx = gx - ix;
        const fy = gy - iy;
        const p = (iy * bw + ix) * 4;
        const d = p + bw * 4;
        for (let c = 0; c < 3; c++) {
          a[o + c] += ((px[p + c] * (1 - fx) + px[p + 4 + c] * fx) * (1 - fy) + (px[d + c] * (1 - fx) + px[d + 4 + c] * fx) * fy) / 4;
        }
      }
    }
  }
  return { a, rows, chips: len / t, near: w / (RATIO * focal) };
}

/** Angle, size and height of a chip at every row, seen at `angle` in the middle of the stack. */
function view(rows: number, angle: number, near: number) {
  const bend = new Float64Array(rows);
  const high = new Float64Array(rows);
  for (let y = 0; y < rows; y++) {
    const u = ((y - (rows - 1) / 2) / V) * 0.95 * near;
    const e = Math.min(1.3, Math.max(-0.3, angle + u));
    const size = 1 / Math.max(0.5, 1 + u * Math.tan(angle));
    bend[y] = BEND * Math.sin(e) * size;
    high[y] = (Math.cos(e) / 0.95) * size;
  }
  return { bend, high };
}

/** Column j of row y after straightening lies this many rows further down in the patch. */
function straighten({ a, rows }: Patch, bend: Float64Array, slope: number): Float32Array {
  const out = new Float32Array(a.length);
  for (let y = 0; y < rows; y++) {
    for (let j = 0; j < COLS; j++) {
      const from = y + (slope * Q[j] - bend[y] * BOW[j]) * V;
      const i = Math.min(rows - 2, Math.max(0, Math.floor(from)));
      const f = Math.min(1, Math.max(0, from - i));
      const p = (i * COLS + j) * 3;
      const o = (y * COLS + j) * 3;
      for (let c = 0; c < 3; c++) out[o + c] = a[p + c] * (1 - f) + a[p + COLS * 3 + c] * f;
    }
  }
  return out;
}

/** Mean colour of every row over the columns from `from` up to `to`. */
function rowMeans(a: Float32Array, rows: number, from: number, to: number): Float64Array {
  const m = new Float64Array(rows * 3);
  const n = to - from;
  for (let y = 0; y < rows; y++) {
    for (let j = from; j < to; j++) {
      const p = (y * COLS + j) * 3;
      m[y * 3] += a[p] / n;
      m[y * 3 + 1] += a[p + 1] / n;
      m[y * 3 + 2] += a[p + 2] / n;
    }
  }
  return m;
}

/** How much looks like an edge at every row, whatever its colour and direction. */
function edges(m: Float64Array): Float64Array {
  const rows = m.length / 3;
  const g = new Float64Array(rows);
  for (let y = 1; y < rows - 1; y++) {
    const p = y * 3;
    g[y] = Math.hypot(m[p + 3] - m[p - 3], m[p + 4] - m[p - 2], m[p + 5] - m[p - 1]) / 2;
  }
  const e = new Float64Array(rows);
  for (let y = 0; y < rows; y++) {
    e[y] = (3 * g[y] + 2 * ((g[y - 1] ?? 0) + (g[y + 1] ?? 0)) + (g[y - 2] ?? 0) + (g[y + 2] ?? 0)) / 9;
  }
  return e;
}

interface Levels {
  /** per zoom and angle: how sharp the seams get, and with which slope */
  sharp: Float64Array[];
  slope: Float64Array[];
}

/** how far from the angle of the last look the next one may be */
const TURNED = rad(7.1);

function level(p: Patch, last?: number): Levels {
  const { a, rows } = p;
  const sharp = ZOOMS.map(() => new Float64Array(ANGLES.length));
  const slope = ZOOMS.map(() => new Float64Array(ANGLES.length));
  const m = new Float64Array(rows * 3);
  const inside = rows > 2 * EDGE + 4;
  ZOOMS.forEach((zoom, z) => {
    if (last !== undefined && z) return;
    ANGLES.forEach((angle, i) => {
      if (last !== undefined && Math.abs(angle - last) > TURNED) return;
      const { bend } = view(rows, angle, p.near * zoom);
      for (const s of SLOPES) {
        // straighten and average in one go; the straight picture itself is not needed yet
        m.fill(0);
        for (let y = 0; y < rows; y++) {
          for (let j = 0; j < COLS; j++) {
            const from = y + (s * Q[j] - bend[y] * BOW[j]) * V;
            const r = Math.min(rows - 2, Math.max(0, Math.floor(from)));
            const f = Math.min(1, Math.max(0, from - r));
            const q = (r * COLS + j) * 3;
            const o = y * 3;
            m[o] += a[q] * (1 - f) + a[q + COLS * 3] * f;
            m[o + 1] += a[q + 1] * (1 - f) + a[q + COLS * 3 + 1] * f;
            m[o + 2] += a[q + 2] * (1 - f) + a[q + COLS * 3 + 2] * f;
          }
        }
        const e = edges(m);
        const from = inside ? EDGE : 0;
        const to = inside ? rows - EDGE : rows;
        let sum = 0;
        for (let y = from; y < to; y++) sum += e[y] * e[y];
        const v = sum / (to - from) / (COLS * COLS);
        if (v > sharp[z][i]) {
          sharp[z][i] = v;
          slope[z][i] = s;
        }
      }
    });
  });
  return { sharp, slope };
}

const top = (a: ArrayLike<number>) => {
  let k = 0;
  for (let i = 1; i < a.length; i++) if (a[i] > a[k]) k = i;
  return k;
};
/** the peak of a parabola through the best point and its two neighbours, in steps */
const between = (a: ArrayLike<number>, i: number) => {
  if (i <= 0 || i >= a.length - 1) return 0;
  const q = a[i - 1] - 2 * a[i] + a[i + 1];
  return q < 0 ? (0.5 * (a[i - 1] - a[i + 1])) / q : 0;
};

/* ------------------------------------------------------------- 2. rungs -- */

interface Ladder {
  /** [height][chips] → how well that many chips fit, and the rows of their edges */
  fit: Float64Array[];
  rungs: (k: number, n: number) => number[];
  /** the same number of chips, set where the colours change */
  aligned: (k: number, n: number) => number[];
  /** what the marks are given for */
  seam: Float64Array;
  step: Float64Array;
  rows: Float64Array;
  groups: Float64Array[];
  mean: number;
  high: Float64Array;
  bend: Float64Array;
  straight: Float32Array;
  n: number;
}

const percentile = (values: ArrayLike<number>, p: number) => {
  const s = Array.from(values).sort((x, y) => x - y);
  const at = (s.length - 1) * p;
  const i = Math.floor(at);
  return s[i] + ((s[i + 1] ?? s[i]) - s[i]) * (at - i);
};

const NEVER = -1e9;

/** what a chip of two colours costs when the rungs are set for the colours */
const TWO_COLOURS = 0.8;
/** the spread (in levels of brightness, squared) that a single colour has anyway */
const GRAIN = 24;
/** How far the rows from `from` up to `to` are from being all of one colour, without the
    seams at either end. */
function motley(rows: Float64Array, N: number, from: number, to: number): number {
  const edge = 0.2 * (to - from);
  const a = Math.max(0, Math.round(from + edge));
  const b = Math.min(N, Math.max(a + 2, Math.round(to - edge)));
  let spread = 0;
  for (let c = 0; c < 3; c++) {
    let s = 0;
    let ss = 0;
    for (let y = a; y < b; y++) {
      const v = rows[y * 3 + c];
      s += v;
      ss += v * v;
    }
    spread += ss / (b - a) - (s / (b - a)) ** 2;
  }
  return Math.log1p(Math.max(0, spread) / GRAIN);
}

function climb(straight: Float32Array, p: Patch, { high, bend }: ReturnType<typeof view>, by: Habits): Ladder {
  const N = p.rows;
  const groups = Array.from({ length: GROUPS }, (_, g) => edges(rowMeans(straight, N, g * 5, g * 5 + 5)));
  /* A seam runs all the way across, the print on the top face does not: judge the
     groups of columns on their own and believe the third weakest. */
  const e = new Float64Array(N);
  const seven = new Float64Array(GROUPS);
  for (let y = 0; y < N; y++) {
    for (let g = 0; g < GROUPS; g++) seven[g] = groups[g][y];
    e[y] = seven.sort()[2];
  }
  // peaks relative to what is around them
  const reach = Math.floor(1.6 * V);
  const local = new Float64Array(N);
  let sum = 0;
  const held = (y: number) => e[Math.min(N - 1, Math.max(0, y))];
  for (let y = -reach; y <= reach; y++) sum += held(y);
  for (let y = 0; y < N; y++) {
    local[y] = sum / (2 * reach + 1);
    sum += held(y + reach + 1) - held(y - reach);
  }
  const floor = 1e-3 + 0.15 * percentile(local, 0.5);
  const seam = e.map((v, y) => Math.min(v / Math.max(local[y], floor), 2.6) - 1);

  // how much the picture changes for good at a row: face to edge, chip to table
  const rows = rowMeans(straight, N, 0, COLS);
  let h = 0;
  for (const v of high) h += v / N;
  h *= V;
  const span = Math.max(2, Math.floor(0.55 * h));
  const gap = Math.max(1, Math.floor(0.12 * h));
  const mean = (from: number, c: number) => {
    let s = 0;
    for (let y = from; y < from + span; y++) s += rows[Math.min(N - 1, Math.max(0, y)) * 3 + c];
    return s / span;
  };
  const raw = Float64Array.from({ length: N }, (_, y) => Math.hypot(...[0, 1, 2].map((c) => mean(y - gap - span, c) - mean(y + gap + 1, c))));
  const first = MARGIN * V;
  const last = N - MARGIN * V;
  const usual = percentile(raw.slice(Math.floor(first), Math.floor(last) + 1), 0.75) + 4;
  const step = raw.map((v) => Math.min(2.5, v / usual) - 1);

  /* Dynamic programming: `cur[y]` is the best way to have stood on k rungs, the last of
     them at row y. The two points that were given pull at the first and the last one, as
     hard as they can be trusted, and where they usually turn out to be. */
  const from = new Float64Array(N);
  const to = new Float64Array(N);
  for (let y = 0; y < N; y++) {
    from[y] = seam[y] + step[y] - by.top.pull * ((y - first) / V - by.top.at) ** 2;
    to[y] = step[y] - by.bottom.pull * ((y - last) / V - by.bottom.at) ** 2;
  }
  const most = Math.min(45, Math.floor(p.chips / 0.62) + 3);
  let least = Infinity;
  let largest = 0;
  for (const v of high) {
    least = Math.min(least, v);
    largest = Math.max(largest, v);
  }
  /** all ladders for one height of a chip; `pure`: what a chip of two colours costs */
  const search = (height: number, pure = 0) => {
    const fit = new Float64Array(most + 1).fill(NEVER);
    const ends = new Int32Array(most + 1);
    const back = Array.from({ length: most + 1 }, () => new Uint8Array(N));
    const d0 = Math.max(3, Math.floor(0.76 * least * height * V));
    const d1 = Math.ceil(1.24 * largest * height * V);
    // the chip that ends at row y and is d rows high has its middle at y - d/2
    const cost: Float64Array[] = [];
    for (let d = d0; d <= d1; d++) {
      cost.push(Float64Array.from({ length: N }, (_, y) => {
        const should = high[Math.min(N - 1, Math.max(0, y - Math.floor(d / 2)))] * height * V;
        const off = d / should - 1;
        return Math.abs(off) > 0.26 ? NEVER : -15 * off * off - (pure && y >= d ? pure * motley(rows, N, y - d, y) : 0);
      }));
    }
    let cur = from;
    for (let n = 1; n <= most; n++) {
      const next = new Float64Array(N).fill(NEVER);
      const how = back[n];
      for (let d = d0; d <= d1; d++) {
        const c = cost[d - d0];
        for (let y = d; y < N; y++) {
          const v = cur[y - d] + c[y];
          if (v > next[y]) {
            next[y] = v;
            how[y] = d;
          }
        }
      }
      for (let y = 0; y < N; y++) {
        next[y] = Math.max(NEVER, next[y] + seam[y]);
        if (next[y] + to[y] > fit[n]) {
          fit[n] = next[y] + to[y];
          ends[n] = y;
        }
      }
      cur = next;
    }
    const rungs = (n: number) => {
      const out = [ends[n]];
      for (let i = n; i > 0; i--) out.unshift(out[0] - back[i][out[0]]);
      return out;
    };
    return { fit, rungs };
  };
  const found = HEIGHTS.map((height) => search(height));
  const fit = found.map((f) => f.fit);
  const rungs = (k: number, n: number) => found[k].rungs(n);
  /* Where one colour ends and the next begins is a better mark than any seam. It does not
     help with how many chips there are, but with whose rows are whose: for the colours the
     same number of rungs is set once more, with that in mind. */
  const byColour = new Map<number, ReturnType<typeof search>>();
  const aligned = (k: number, n: number) => {
    if (!byColour.has(k)) byColour.set(k, search(HEIGHTS[k], TWO_COLOURS));
    const f = byColour.get(k)!;
    return f.fit[n] > -1e6 ? f.rungs(n) : rungs(k, n);
  };
  let all = 0;
  const a = Math.floor(first);
  const b = Math.floor(last) + 1;
  for (const g of groups) for (let y = a; y < b; y++) all += g[y];
  return { fit, rungs, aligned, seam, step, rows, groups, mean: all / GROUPS / (b - a) + 1e-3, high, bend, straight, n: N };
}

/* ------------------------------------------------------------ 3. weigh -- */

/** What speaks for one number of chips, in the order of WEIGHTS. */
function evidence(L: Ladder, at: number[], base: number, height: number, guess: number, colours: Colours): number[] {
  const { seam, step, rows, n: N } = L;
  const n = at.length - 1;
  const first = MARGIN * V;
  const last = N - MARGIN * V;
  const gaps = at.slice(1).map((y, i) => y - at[i]);
  const chip = (at[n] - at[0]) / n;
  const inner = at.slice(1, -1).map((y) => seam[y]);
  const rel = gaps.map((d, i) => d / (L.high[Math.floor((at[i] + at[i + 1]) / 2)] * V));
  const usual = rel.reduce((s, v) => s + v, 0) / n;
  const colour = (from: number, to: number) => {
    const a = Math.max(0, Math.round(from));
    const b = Math.min(N, Math.round(to));
    const pick = b > a ? Array.from({ length: b - a }, (_, i) => a + i) : [Math.min(N - 1, Math.max(0, a))];
    return [0, 1, 2].map((c) => percentile(pick.map((y) => rows[y * 3 + c]), 0.5));
  };
  const q = 0.18 * chip;
  const c1 = colour(at[0] + q, at[1] - q);
  const above = colour(at[0] - chip + q, at[0] - q);
  const cn = colour(at[n - 1] + q, at[n] - q);
  const below = colour(at[n] + q, at[n] + chip - q);
  const c2 = n > 1 ? colour(at[1] + q, at[2] - q) : c1;
  const cm = n > 1 ? colour(at[n - 2] + q, at[n - 1] - q) : cn;
  let spread = 6;
  const lo = Math.floor(first);
  const hi = Math.floor(last) + 1;
  for (let c = 0; c < 3; c++) {
    let s = 0;
    let ss = 0;
    for (let y = lo; y < hi; y++) {
      s += rows[y * 3 + c];
      ss += rows[y * 3 + c] ** 2;
    }
    spread += Math.sqrt(Math.max(0, ss / (hi - lo) - (s / (hi - lo)) ** 2));
  }
  const far = (a: number[], b: number[]) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) / spread;
  /** the side of a cylinder gets darker towards its edges, a flat face does not */
  const round = (from: number, to: number) => {
    const a = Math.max(0, Math.round(from));
    const b = Math.min(N, Math.round(to));
    if (b <= a) return 0;
    const col = new Float64Array(COLS);
    for (let y = a; y < b; y++) for (let j = 0; j < COLS; j++) for (let c = 0; c < 3; c++) col[j] += L.straight[(y * COLS + j) * 3 + c] / 3 / (b - a);
    const avg = (f: number, t: number) => col.slice(f, t).reduce((s, v) => s + v, 0) / (t - f);
    const mid = (COLS - 1) / 2;
    return (avg(mid - 4, mid + 5) - (avg(0, 5) + avg(COLS - 5, COLS)) / 2) / (avg(0, COLS) + 5);
  };
  const reach = Math.floor(1.25 * chip);
  const strongest = (y: number) => {
    let m = -Infinity;
    for (let i = Math.max(0, y - reach); i <= Math.min(N - 1, y + reach); i++) m = Math.max(m, step[i]);
    return step[y] - m;
  };
  /** is it there in every group of columns? */
  const across = (y: number) => {
    let least = 3;
    for (const g of L.groups) {
      let m = 0;
      for (let i = Math.max(0, y - 1); i <= Math.min(N - 1, y + 1); i++) m = Math.max(m, g[i]);
      least = Math.min(least, m / L.mean);
    }
    return least;
  };
  const dTop = (at[0] - first) / V;
  const dBottom = (at[n] - last) / V;
  const size = usual / height - 1;
  return [
    base,
    inner.reduce((s, v) => s + v, 0),
    inner.filter((v) => v < 0.1).length,
    rel.reduce((s, v) => s + (v / usual - 1) ** 2, 0) * 10,
    (size / 0.03) ** 2,
    dTop ** 2,
    dBottom ** 2,
    step[at[0]],
    step[at[n]],
    seam[at[0]],
    seam[at[n]],
    far(above, c1),
    far(below, cn),
    n,
    Math.abs(dTop),
    Math.abs(dBottom),
    round(at[0] + q, at[1] - q) - round(at[0] - chip + q, at[0] - q),
    n * Math.abs(size),
    far(c1, c2),
    far(cn, cm),
    strongest(at[0]),
    strongest(at[n]),
    across(at[0]),
    across(at[n]),
    Math.abs((at[n] - at[0]) / (last - first) - 1) * n,
    dTop,
    dBottom,
    n === guess ? 1 : 0,
    Math.max(0, guess - n),
    Math.max(0, n - guess),
    /* A stack with several colours has to show the border between them, or a chip has been
       left out at the top; one with a single colour must not have any, or a piece of the
       table has been counted in. */
    colours.runs.length < 2 ? 0 : Math.max(0, 0.45 - colours.far) / 0.45,
    colours.runs.length < 2 ? Math.min(1, Math.max(0, colours.far - 0.15)) : 0,
    ...rims(L, at[0]),
  ];
}

/** how far the seven groups of columns are bowed, on average */
const GROUP_BOW = Array.from({ length: GROUPS }, (_, g) => {
  const q = (Q[g * 5] + Q[g * 5 + 1] + Q[g * 5 + 2] + Q[g * 5 + 3] + Q[g * 5 + 4]) / 5;
  return 1 - Math.sqrt(1 - q * q);
});
/**
 * From almost level with the table, the top face is a sliver just about as high as a chip,
 * and its far rim looks like one more edge. But it curves the other way. Does the first
 * line do that? And is there one that does where, for this angle, the far rim has to be?
 */
function rims(L: Ladder, y: number): [number, number] {
  const N = L.n;
  const bend = (row: number) => L.bend[Math.min(N - 1, Math.max(0, Math.round(row)))];
  const strength = (rowOf: (g: number) => number) => {
    let sum = 0;
    L.groups.forEach((e, g) => {
      const r = Math.min(N - 1, Math.max(0, Math.round(rowOf(g))));
      sum += Math.min(3, Math.max(e[r], e[r - 1] ?? 0, e[r + 1] ?? 0) / L.mean) / GROUPS;
    });
    return sum;
  };
  const farRim = (row: number) => strength((g) => row + 2 * bend(row) * GROUP_BOW[g] * V);
  const behind = y - 2 * bend(y) * V;
  return [farRim(y) - strength(() => y), behind >= 1 ? farRim(behind) : 1];
}

/** What can be expected of whoever has pointed at the stacks. */
export interface Habits {
  /** where the real edge is, seen from the point that was given (in chips, downwards), and
      how much that is worth */
  top: { at: number; pull: number };
  bottom: { at: number; pull: number };
  /** weight ÷ spread of every piece of evidence; fitted by the scripts named in the specs */
  weights: readonly number[];
}
/** The phone's own network (lib/stackFinder); fitted by docs/live-stacks/finder/fit.py. */
export const EYE: Habits = {
  top: { at: 0, pull: 4 },
  bottom: { at: 0, pull: 4 },
  weights: [
    0.1205, 0.5242, -0.1306, -1.944, -0.03064, 0.1941, 0.3437, 0.5004,
    -0.03373, -0.09717, 0.5595, 0.08921, -0.6438, 0.09491, -1.893, -1.622,
    0.6619, -0.8335, -0.4237, -0.5227, 0.00474, 0.2421, 0.2372, 0.2393,
    -0.316, -0.5045, -0.6562, 0.7738, 0.2191, 0.2969, 2.128, -0.148,
    0.1053, 0.5356,
  ],
};

/**
 * The colour of every chip of a line-up, red, green and blue as they are in the picture.
 *
 * It is taken where the chip is purest. A rung can be a third of a chip off, and then the
 * piece between two rungs is partly the chip above; the rows that are most alike among
 * themselves belong to one chip alone.
 */
function chipColours(L: Ladder, at: number[]): number[][] {
  const { rows, straight, n: N } = L;
  return at.slice(1).map((b, i) => {
    const h = b - at[i];
    const long = Math.max(2, Math.round(PURE * h));
    const first = Math.round(at[i] + 0.1 * h);
    const last = Math.max(first, Math.round(b - 0.1 * h) - long);
    let from = first;
    let least = Infinity;
    for (let y = first; y <= last; y++) {
      let spread = 0;
      for (let c = 0; c < 3; c++) {
        let s = 0;
        let ss = 0;
        for (let q = y; q < y + long; q++) {
          const v = rows[Math.min(N - 1, q) * 3 + c];
          s += v;
          ss += v * v;
        }
        spread += ss / long - (s / long) ** 2;
      }
      // all else being equal the middle: that is furthest away from both neighbours
      const off = (y + long / 2 - (at[i] + b) / 2) / h;
      const cost = spread + 60 * off * off;
      if (cost < least) {
        least = cost;
        from = y;
      }
    }
    return [0, 1, 2].map((c) => {
      const v: number[] = [];
      for (let y = from; y < from + long; y++) for (let j = 6; j < COLS - 6; j++) v.push(straight[(Math.min(N - 1, y) * COLS + j) * 3 + c]);
      return percentile(v, 0.5);
    });
  });
}
/** how much of a chip's height is looked at for its colour */
const PURE = 0.4;

/** ... hue first, so that a shadow is not a new colour: for comparing neighbours */
const hueFirst = (rgb: number[]): number[] => {
  const sum = rgb[0] + rgb[1] + rgb[2] + 30;
  return [...rgb.map((v) => (v / sum) * 3), Math.log(sum / 3) * 0.25];
};

interface Colours {
  runs: number[];
  /** how different two neighbouring runs are at least; for a single run, how different its
      two most different parts are */
  far: number;
}

/**
 * Where one colour ends and the next begins: the best cut of a stack into `runs` pieces.
 * For the counting only: which colours they are is worked out in lib/chipNames.
 */
export function cutRuns(chips: number[][], runs: number): Colours {
  const n = chips.length;
  // a stack of one colour is cut in two as well, to see whether there is anything to cut
  const m = Math.max(2, runs);
  if (n < m) return { runs: runs > 1 ? chips.map(() => 1) : [n], far: 0 };
  const dims = chips[0].length;
  const spread = (from: number, to: number) => {
    let out = 0;
    for (let c = 0; c < dims; c++) {
      let s = 0;
      let ss = 0;
      for (let i = from; i < to; i++) {
        s += chips[i][c];
        ss += chips[i][c] ** 2;
      }
      out += ss - (s * s) / (to - from);
    }
    return out;
  };
  const best = Array.from({ length: m + 1 }, () => new Float64Array(n + 1).fill(Infinity));
  const back = Array.from({ length: m + 1 }, () => new Int32Array(n + 1));
  best[0][0] = 0;
  for (let g = 1; g <= m; g++) {
    for (let j = g; j <= n; j++) {
      for (let i = g - 1; i < j; i++) {
        const v = best[g - 1][i] + spread(i, j);
        if (v < best[g][j]) {
          best[g][j] = v;
          back[g][j] = i;
        }
      }
    }
  }
  const cuts = [n];
  for (let g = m; g > 0; g--) cuts.unshift(back[g][cuts[0]]);
  const mean = cuts.slice(1).map((to, i) =>
    Array.from({ length: dims }, (_, c) => chips.slice(cuts[i], to).reduce((s, v) => s + v[c], 0) / (to - cuts[i])));
  const far = Math.min(...mean.slice(1).map((v, i) => Math.hypot(...v.map((x, c) => x - mean[i][c]))));
  return { runs: runs > 1 ? cuts.slice(1).map((to, i) => to - cuts[i]) : [n], far };
}

/* ------------------------------------------------------------ one photo -- */

/**
 * All stacks of one photo together: they stand on one table, were seen from one place
 * and are made of one kind of chip, so the angle and the height of a chip are settled by
 * all of them. That is what makes a stack of two chips countable.
 */
export async function measure(
  photo: Pixels,
  spots: Spot[],
  /** in pixels of this picture; it is only another number if the picture was cut out of a larger one */
  focal = FOCAL * Math.max(photo.width, photo.height),
  /** called between two stacks, so that a phone can draw a frame in the meantime */
  breathe: () => Promise<void> = () => Promise.resolve(),
  /** the angle (degrees) the same table was just seen at: only its surroundings are tried,
      which takes a seventh of the time */
  last?: number,
  /** who has pointed at them */
  by: Habits = EYE,
): Promise<Measured[]> {
  if (!spots.length) return [];
  const stacks: { patch: Patch; levels: Levels; weight: number }[] = [];
  for (const s of spots) {
    const patch = cut(photo, s, focal);
    stacks.push({ patch, levels: level(patch, last === undefined ? undefined : rad(Math.min(46, Math.max(0, last)))), weight: Math.min(1, 0.4 + patch.chips / 8) });
    await breathe();
  }
  const peak = (l: Levels) => Math.max(1e-12, ...l.sharp.map((s) => s[top(s)]));

  // the angle at the table, agreed on by all stacks
  let zoom = 0;
  let table = 0;
  let best = -Infinity;
  ZOOMS.forEach((z, k) => {
    for (let deg = 0; deg < 60; deg++) {
      let sum = 0;
      for (const { patch, levels, weight } of stacks) {
        const mid = rad(deg) - (patch.chips / 2) * 0.95 * patch.near * z;
        const i = mid / rad(2);
        const lo = Math.floor(i);
        const at = (n: number) => Math.log(levels.sharp[k][n] / peak(levels) + 1e-6);
        sum += weight * (i < 0 || i > ANGLES.length - 1 ? -3 : lo === ANGLES.length - 1 ? at(lo) : at(lo) * (1 - (i - lo)) + at(lo + 1) * (i - lo));
      }
      if (sum > best) {
        best = sum;
        zoom = k;
        table = rad(deg);
      }
    }
  });

  const ladders: { ladder: Ladder; angle: number }[] = [];
  for (const { patch, levels, weight } of stacks) {
    const near = patch.near * ZOOMS[zoom];
    const mid = table - (patch.chips / 2) * 0.95 * near;
    const sharp = levels.sharp[zoom];
    const most = Math.max(1e-12, sharp[top(sharp)]);
    const score = ANGLES.map((angle, i) => Math.log(sharp[i] / most + 1e-6) * weight * 3 - ((angle - mid) / rad(3)) ** 2 / 2);
    const i = top(score);
    const angle = ANGLES[i] + between(score, i) * rad(2);
    const seen = view(patch.rows, angle, near);
    ladders.push({ ladder: climb(straighten(patch, seen.bend, levels.slope[zoom][i]), patch, seen, by), angle });
    await breathe();
  }

  // and the height of a chip
  const agreed = HEIGHTS.map((h, k) =>
    ladders.reduce((sum, { ladder: { fit } }) => {
      const over = Math.max(...fit.map((f) => f[top(f)]));
      return sum + Math.max(-6, fit[k][top(fit[k])] - over);
    }, -(((h - 1) / 0.05) ** 2) / 2));
  const k = top(agreed);
  const height = HEIGHTS[k] + between(agreed, k) * 0.02;

  return ladders.map(({ ladder, angle }, i) => {
    const { fit } = ladder;
    const found = Array.from({ length: fit[0].length - 1 }, (_, j) => {
      const n = j + 1;
      const s = HEIGHTS.map((h, q) => fit[q][n] - ((height - h) / 0.025) ** 2 / 2);
      const q = top(s);
      return { n, q, s: s[q] };
    })
      .filter((c) => c.s > -1e6)
      .sort((x, y) => y.s - x.s)
      .slice(0, 6);
    if (!found.length) return { counts: [], angle: (angle * 180) / Math.PI };
    const guess = spots[i].guess ?? found[0].n;
    const lines = found.map((c) => ladder.rungs(c.q, c.n));
    const paint = found.map((c) => chipColours(ladder, ladder.aligned(c.q, c.n)));
    const chips = paint.map((p) => p.map(hueFirst));
    const colours = chips.map((c) => cutRuns(c, spots[i].runs ?? 1));
    const spoke = lines.map((at, j) => evidence(ladder, at, found[j].s, height, guess, colours[j]));
    const marks = spoke.map((e) => e.reduce((s, v, w) => s + v * (by.weights[w] ?? 0), 0));
    const over = Math.max(...marks);
    const odds = marks.map((m) => Math.exp(m - over));
    const sum = odds.reduce((s, v) => s + v, 0);
    return {
      angle: (angle * 180) / Math.PI,
      counts: found
        .map((c, j) => ({
          n: c.n,
          p: odds[j] / sum,
          runs: colours[j].runs,
          rungs: lines[j].map((y) => (y - MARGIN * V) / (ladder.n - 2 * MARGIN * V)),
          evidence: spoke[j],
          chips: chips[j],
          paint: paint[j],
        }))
        .sort((x, y) => y.p - x.p),
    };
  });
}
