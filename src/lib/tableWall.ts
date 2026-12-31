/**
 * The phone's table, on the wall.
 *
 * Whoever moves chips on the phone and looks up has to see the same thing, only bigger:
 * everybody in the same direction, the same piles, the case in the same corner. So the big
 * screen has no layout of its own. It lays the table the way an open phone `k` times smaller
 * would (lib/tableFit), and takes everything times `k`.
 *
 * Pure: tableWall.test.ts.
 */
import { pileSpots } from './chipPiles.ts';
import { chipsRound, crowded, insideFelt, layTable, plateOf, project, TABLE_MAX, unproject, type Laid, type Rect, type TableFit, type Vec } from './tableFit.ts';

/** more people than fit round the table: both screens show the list */
export const wallHolds = (n: number) => n > 0 && n <= TABLE_MAX;

/** The same table for a window `k` times as big. The camera stays where it is. */
export function enlarge({ fit, seats, s }: Laid, k: number): Laid {
  return {
    fit: { ...fit, w: fit.w * k, h: fit.h * k, px: fit.px * k },
    seats: seats.map((x) => ({ ...x, sx: x.sx * k, sy: x.sy * k })),
    s: s * k,
  };
}

/** What stands in somebody's way when something is to be written on the cloth. */
export interface Heap {
  at: { x: number; z: number };
  spots: { x: number; z: number }[];
  /** the tallest pile, in chip thicknesses */
  tall: number;
}

/** how far up a pile of n chips reaches, in chip radii */
const HIGH = 0.1744;

/**
 * The biggest place in the middle of the cloth, `aspect` times as wide as high, that nobody's
 * chips stand on or in front of, and nobody's name either. Pixels.
 */
export function freeMiddle(fit: TableFit, heaps: Heap[], aspect: number, plates: Rect[] = []): Rect {
  const chips = heaps.map(({ at, spots, tall }) => {
    const p = spots.map((o) => project(fit, { x: at.x + o.x, y: 0, z: at.z + o.z }));
    const r = fit.px * 1.15;
    const flat = r * Math.sin(fit.elev);
    const up = tall * HIGH * fit.px * Math.cos(fit.elev);
    return {
      l: Math.min(...p.map((q) => q.x)) - r,
      r: Math.max(...p.map((q) => q.x)) + r,
      t: Math.min(...p.map((q) => q.y)) - flat - up,
      b: Math.max(...p.map((q) => q.y)) + flat,
    };
  });
  const air = fit.px * 0.4;
  const boxes = [...chips, ...plates.map((p) => ({ l: p.left - air, r: p.left + p.width + air, t: p.top - air, b: p.top + p.height + air }))];
  const top = project(fit, { x: 0, y: 0, z: -fit.b }).y + fit.px * 0.5;
  const low = project(fit, { x: 0, y: 0, z: fit.b }).y - fit.px * 0.5;
  /** how far the cloth goes to either side at this height of the window */
  const cloth = (y: number) => {
    let lo = 0;
    let hi = fit.w / 2;
    for (let i = 0; i < 24; i++) {
      const x = (lo + hi) / 2;
      const p = unproject(fit, fit.w / 2 + x, y, 0);
      if (insideFelt(fit, p.x, p.z) > 0.6) lo = x;
      else hi = x;
    }
    return lo;
  };
  // from chip to chip, and a few in between: at its round ends the cloth is narrow
  const lines = [...Array.from({ length: 25 }, (_, i) => top + ((low - top) * i) / 24), ...boxes.flatMap((b) => [b.t, b.b])].filter((y) => y >= top && y <= low).sort((a, b) => a - b);
  const wide = lines.map(cloth);
  const mid = fit.w / 2;
  let best: Rect = { left: mid, top: (top + low) / 2, width: 0, height: 0 };
  for (let i = 0; i < lines.length; i++) {
    for (let j = i + 1; j < lines.length; j++) {
      const [t, b] = [lines[i], lines[j]];
      const side = Math.min(wide[i], wide[j], ...boxes.filter((x) => x.t < b - 0.5 && x.b > t + 0.5).map((x) => (x.l > mid ? x.l - mid : x.r < mid ? mid - x.r : 0)));
      const height = Math.min(b - t, (2 * side) / aspect);
      if (height <= best.height) continue;
      best = { left: mid - side, top: t, width: 2 * side, height: b - t };
    }
  }
  return best;
}

/** Everybody's chips at their most: what is written in the middle must not grow and shrink
 *  with every pot. */
const fullHeaps = (l: Laid): Heap[] => {
  const spots = l.seats.map(() => pileSpots(l.seats.length <= 6 ? 6 : 4));
  return chipsRound(l.fit, l.seats, spots).map((at: Vec, i) => ({ at, spots: spots[i], tall: 9 }));
};

export interface Wall extends Laid {
  /** how many times the phone it is */
  k: number;
  /** where the blinds are written */
  middle: Rect;
}

/** Letters bigger than this do not make a name easier to read from the sofa, they only push
 *  the table aside (1 = as on a closed phone, for every so many pixels of height). */
const ENOUGH = 1 / 400;

/**
 * The table for this wall and this many people. Everything is one trade: big letters at the
 * places, big chips, and enough cloth between them for the blinds, all to be read from the
 * sofa. `need` is the room the middle should have; within that the letters come first.
 */
export function layWall(w: number, h: number, n: number, need: { w: number; h: number }): Wall {
  const aspect = need.w / need.h;
  let best: Wall | null = null;
  let most = -1;
  // the most promising first, and no further than something better could still come
  const tries = [1, 0.88, 0.76, 0.64].flatMap((chip) => Array.from({ length: 9 }, (_, i) => ({ chip, k: 2.6 - i * 0.2 })));
  const gain = (t: { chip: number; k: number }, s: number) => Math.min(s * t.k, h * ENOUGH + (s * t.k - h * ENOUGH) * 0.1) * t.chip ** 0.3;
  tries.sort((a, b) => gain(b, 1) - gain(a, 1));
  for (const t of tries) {
    if (gain(t, 1.12) <= most) break;
    const small = layTable(w / t.k, h / t.k, n, t.chip);
    const can = gain(t, small.s) * (crowded(small) ? 0.15 : 1);
    if (can <= most) continue;
    const laid = enlarge(small, t.k);
    const middle = freeMiddle(laid.fit, fullHeaps(laid), aspect, laid.seats.map((x) => plateOf(laid.fit, x, laid.s)));
    const score = can * Math.min(1, middle.width / need.w, middle.height / need.h) ** 3;
    if (score > most) {
      most = score;
      best = { ...laid, k: t.k, middle };
    }
  }
  return best!;
}
