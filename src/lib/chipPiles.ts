/**
 * Which chips lie in front of somebody who holds this much?
 *
 * The app knows what a stack is WORTH, not what it is made of. The table view
 * (components/LiveTable) draws it all the same, and it should not be a decoration: what
 * lies there adds up to the amount, and somebody who has just sat down has exactly the
 * chips the Plan tab hands out. From there a stack grows and shrinks the way a real one
 * does: more of everything first, then the small change is traded up.
 *
 * Pure numbers, no React and no three.js: chipPiles.test.ts holds the sums.
 */
export interface ChipCount {
  value: number;
  n: number;
}

/** Nobody gets more chips than this drawn: past it the change is traded up. */
export const MAX_DRAWN = 34;
/** A pile taller than this hides the player behind it. */
export const MAX_PILE = 12;
/** ...unless the chips have been counted: then it is what lies there, as far as there is room. */
export const MAX_SEEN_PILE = 15;

/**
 * `units` as chips. `base` is the starting stack (the mix everybody was dealt), `values`
 * every chip that may be used. Adds up to `units` exactly wherever the smallest chip can
 * make it; what is less than one smallest chip is left out.
 */
export function chipsFor(units: number, base: ChipCount[], values: number[], max = MAX_DRAWN): ChipCount[] {
  const have = [...new Set([...base.map((b) => b.value), ...values])].filter((v) => v > 0).sort((a, b) => a - b);
  if (!(units > 0) || !have.length) return [];
  const count = new Map<number, number>();
  const add = (v: number, n: number) => count.set(v, (count.get(v) ?? 0) + n);

  const baseUnits = base.reduce((s, b) => s + b.value * b.n, 0);
  let rest = Math.round(units);
  if (baseUnits > 0) {
    const k = units / baseUnits;
    for (const b of base) {
      const n = Math.floor(b.n * k + 1e-9);
      if (n > 0 && b.value > 0) {
        add(b.value, n);
        rest -= n * b.value;
      }
    }
  }
  fill(rest, have, count);

  /* Too many to look at: hand over small ones for one bigger, the way a table colours up,
     smallest first, but never the last few of them. */
  const total = () => [...count.values()].reduce((s, n) => s + n, 0);
  for (let guard = 0; total() > max && guard < 400; guard++) {
    if (!tradeUp(have, count, 3) && !tradeUp(have, count, 0)) break;
  }
  return have.filter((v) => (count.get(v) ?? 0) > 0).map((v) => ({ value: v, n: count.get(v)! }));
}

/**
 * Somebody's chips have been counted one by one (a photo, or colour by colour): then it is
 * known what lies there, and that is what is drawn. What has come and gone since is put on it
 * and taken off it the way it goes at a table: paid in the biggest chips that fit, and change
 * is given where there is none. More than `piles` full piles is traded up, as above. Null where
 * this set cannot do that; then it is a guess again.
 */
export function chipsSince(seen: ChipCount[], units: number, base: ChipCount[], values: number[], piles = 6): ChipCount[] | null {
  const have = [...new Set(values)].filter((v) => v > 0).sort((a, b) => a - b);
  const count = new Map<number, number>();
  const put = (chips: ChipCount[]) => chips.forEach((c) => count.set(c.value, (count.get(c.value) ?? 0) + c.n));
  const worth = () => [...count].reduce((s, [v, n]) => s + v * n, 0);
  const goal = Math.round(units);
  put(seen.filter((c) => c.n > 0));
  if (!(goal > 0) || !count.size || [...count.keys()].some((v) => !have.includes(v))) return null;

  if (worth() < goal) put(chipsFor(goal - worth(), base, have));
  let owed = worth() - goal;
  for (const v of [...have].reverse()) {
    const n = Math.min(count.get(v) ?? 0, Math.floor(owed / v));
    if (n > 0) put([{ value: v, n: -n }]);
    owed -= Math.max(0, n) * v;
  }
  if (owed > 0) {
    const big = have.find((v) => v > owed && (count.get(v) ?? 0) > 0);
    if (!big) return null;
    put([{ value: big, n: -1 }, ...chipsFor(big - owed, [], have)]);
  }
  if (worth() !== goal) return null;
  const room = Math.max(piles, [...count.values()].filter((n) => n > 0).length);
  const need = () => [...count.values()].reduce((s, n) => s + Math.ceil(n / MAX_SEEN_PILE), 0);
  for (let guard = 0; need() > room && guard < 900; guard++) {
    if (!tradeUp(have, count, 3) && !tradeUp(have, count, 0)) break;
  }
  return have.filter((v) => (count.get(v) ?? 0) > 0).map((v) => ({ value: v, n: count.get(v)! }));
}

/** What is left over, in the fewest chips that hit it (a 60 out of 25s and 10s is 25+25+10,
 *  a 30 is three 10s: taking the biggest first would strand it at 25). */
function fill(rest: number, values: number[], into: Map<number, number>) {
  if (rest <= 0) return;
  const small = values[0];
  const top = values[values.length - 1];
  // big sums: the bulk in big chips, the end of it exactly
  while (rest > top * 4) {
    const n = Math.floor(rest / top) - 3;
    into.set(top, (into.get(top) ?? 0) + n);
    rest -= n * top;
  }
  const step = values.reduce(gcd);
  const size = Math.floor(rest / step);
  const best = new Array<number>(size + 1).fill(Infinity);
  const from = new Array<number>(size + 1).fill(0);
  best[0] = 0;
  for (let i = 1; i <= size; i++) {
    for (const v of values) {
      const j = i - v / step;
      if (j >= 0 && best[j] + 1 < best[i]) {
        best[i] = best[j] + 1;
        from[i] = v;
      }
    }
  }
  let at = size;
  while (at > 0 && best[at] === Infinity) at--;
  if (small <= 0) return;
  while (at > 0) {
    const v = from[at];
    into.set(v, (into.get(v) ?? 0) + 1);
    at -= v / step;
  }
}

const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);

/** One trade: k small chips for one bigger. Says whether there was one to make. */
function tradeUp(values: number[], count: Map<number, number>, keep: number): boolean {
  for (let i = 0; i < values.length - 1; i++) {
    const v = values[i];
    const n = count.get(v) ?? 0;
    for (let j = i + 1; j < values.length; j++) {
      const w = values[j];
      if (w % v !== 0) continue;
      const k = w / v;
      if (k > 1 && n - k >= keep) {
        count.set(v, n - k);
        count.set(w, (count.get(w) ?? 0) + 1);
        return true;
      }
      break;
    }
  }
  return false;
}

/** The chips as piles: one per value, small ones first (they are the tall ones and stand at
 *  the back). One that would grow too tall is cut into even ones, as anybody would do it:
 *  seven and six, not twelve and one. */
export function pilesOf(chips: ChipCount[], maxPile = MAX_PILE, maxPiles = 6): ChipCount[] {
  const piles: ChipCount[] = [];
  for (const c of [...chips].sort((a, b) => a.value - b.value)) {
    const k = Math.ceil(c.n / maxPile);
    for (let i = 0; i < k; i++) piles.push({ value: c.value, n: Math.floor(c.n / k) + (i < c.n % k ? 1 : 0) });
  }
  while (piles.length > maxPiles) {
    // more piles than there is room for: the smallest one goes on top of its own kind
    const i = piles.findIndex((p, k) => k > 0 && piles[k - 1].value === p.value);
    // one of every kind has to stay, or it would not be the amount any more
    if (i < 0) break;
    piles[i - 1] = { value: piles[i].value, n: piles[i - 1].n + piles[i].n };
    piles.splice(i, 1);
  }
  return piles;
}

/** Where the piles of one player stand, in chip radii: x to the right, z towards the eye.
 *  Two rows, the first ones (tall) behind; `flat` puts them all in one. */
export function pileSpots(k: number, flat = false, gap = 2.12): { x: number; z: number }[] {
  if (flat) return Array.from({ length: k }, (_, i) => ({ x: (i - (k - 1) / 2) * gap, z: 0 }));
  const rows = k <= 3 ? [Math.min(2, k), k - Math.min(2, k)] : [Math.ceil(k / 2), Math.floor(k / 2)];
  const out: { x: number; z: number }[] = [];
  const deep = rows[1] > 0;
  rows.forEach((n, r) => {
    for (let i = 0; i < n; i++) {
      out.push({ x: (i - (n - 1) / 2) * gap, z: deep ? (r - 0.5) * gap * 0.94 : 0 });
    }
  });
  return out;
}
