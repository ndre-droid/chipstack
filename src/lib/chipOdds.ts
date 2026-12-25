import { unitsOf, type Look, type Part, type ScanChip, type ScanColor } from './chipScan.ts';

/**
 * What to believe about a table full of stacks.
 *
 * Three witnesses can say something about a stack: the phone, which measured it
 * (lib/seamEye), Claude, who may have looked at it closely (lib/chipScan, `judge`), and
 * the money on the table, which is known to the cent. None of them is always right, and
 * they are wrong in different ways, so nothing here is a majority vote: every number a
 * stack could be gets a probability, and the witnesses multiply.
 *
 * The money is by far the strongest of the three. Twenty stacks that were each measured
 * with "95 % sure" are all right in only one round out of three - but if they add up to
 * exactly what was bought in, there is hardly any other way that can have happened.
 */

/** one way to read a stack, and how likely it is */
export interface Reading {
  parts: Part[];
  p: number;
}

/** everything that has been seen of one stack so far */
export interface Seen {
  /** Claude, in the whole photo: the colours from top to bottom */
  colors: ScanColor[];
  /** what the colours could be instead, with how likely each line-up is (the first one is
      `colors`); missing if whoever named them did not say */
  tints?: { colors: ScanColor[]; p: number }[];
  /** what the edge of the chips looks like, for each of the `colors` (lib/chipLight) */
  tones?: number[][];
  /** ... and how many chips it took it for */
  guess: number | null;
  /** nothing stands in front of it */
  clear: boolean;
  /** seen from so far above that the top face gets in the way of the count */
  steep: boolean;
  /** the phone sees a second colour where Claude named one */
  hidden: boolean;
  /** the phone's own count: how likely each number is, and how many of each colour that would be */
  counts: { n: number; p: number; runs: number[] }[];
  /** Claude, looking closely */
  looks: Look[];
  /** a person has typed or confirmed this: not up for discussion */
  fixed?: Part[];
}

/**
 * Is this stack counted, or does somebody have to look again?
 *
 * With the money on its side a stack needs far less certainty of its own. Two exceptions,
 * because the money cannot see one chip too many here and the same chip missing there:
 *  - it may only choose between things that were seen. If it takes a number hardly anybody
 *    believed in to make the table add up, that stack gets a closer look first;
 *  - if the phone has turned out not to be good at this tonight, every stack gets one.
 *
 * `alone`: there is nobody to take a closer look but the people at the table. If the sum is
 * off, that is mostly chips in the pot or a buy-in nobody has entered, and asking them to
 * check all twenty stacks for it would be worse than being a chip off: `suspect` names one.
 */
export const isSure = (s: { p: number; own: number; looks: number }, round: Pick<Verdict, 'fits' | 'faith' | 'total'>, alone = false) => {
  if (round.fits) return s.p >= 0.88 && s.own >= 0.25 && (s.looks > 0 || round.faith > 0.5);
  // the money says something is wrong; without any money there is nothing to say so
  return s.p >= (round.total && !alone ? 0.97 : 0.93);
};
/** ...and with that many stacks, "every one of them quite sure" is still not "all of them" */
export const isDone = (v: Verdict) => v.stacks.every((s) => isSure(s, v)) && (!v.fits || v.all >= 0.9);

/**
 * How far the phone's own count can be believed is not known: it was taught on rendered
 * chips, not on the ones on this table. So there are three theories, "it can do this",
 * "it mostly can" and "it is lost here", and the evening decides between them. If the
 * first closer looks contradict the phone, everything else it said gets doubtful too.
 */
const TRUST = [0.97, 0.85, 0.5];
const PRIOR = [0.6, 0.28, 0.12];
/** The live count is many looks and not one, and it has been held against real photos of
    these chips before it was allowed to write anything down (see the spec of 2026-12-25). */
export const LIVE_PRIOR = [0.9, 0.08, 0.02];
/** the theories, after so many stacks of these very chips that were proved right or wrong */
export function trustAfter(hits: number, misses: number, prior: readonly number[] = PRIOR): number[] {
  const k = Math.min(1, 60 / Math.max(1, hits + misses)); // an old streak must not drown out a new lamp
  const w = TRUST.map((t, i) => {
    const hit = t * 0.95 + (1 - t) * 0.3;
    return prior[i] * hit ** (hits * k) * (1 - hit) ** (misses * k);
  });
  const sum = w.reduce((a, b) => a + b, 0);
  return w.map((v) => v / sum);
}

/** how likely it is to be off by 0, 1, 2 … chips (both directions together make up 1) */
const NEAR = [0.3, 0.28, 0.05, 0.015, 0.005, 0.002];
const LOOK_EVEN = [0.93, 0.03, 0.004, 0.0005];
const LOOK_ODD = [0.7, 0.11, 0.03, 0.004];
const near = (table: number[], d: number) => table[Math.min(Math.abs(d), table.length - 1)];

const colorsOf = (parts: Part[]) => parts.map((p) => p.color).join();
const chipsIn = (parts: Part[]) => parts.reduce((n, p) => n + p.n, 0);
const same = (a: Part[], b: Part[]) => a.length === b.length && a.every((p, i) => p.color === b[i].color && p.n === b[i].n);
/** another number of chips in the same colours: the biggest run takes the difference */
function resize(parts: Part[], n: number): Part[] | null {
  const big = parts.reduce((k, p, i) => (p.n > parts[k].n ? i : k), 0);
  const left = n - chipsIn(parts) + parts[big].n;
  return left >= 1 ? parts.map((p, i) => (i === big ? { ...p, n: left } : p)) : null;
}

/** All ways to read one stack, with their weight under each of the theories. */
interface Options {
  parts: Part[][];
  /** [theory][reading], not made up to 1 yet */
  weight: number[][];
  /** [theory]: the chance that it is something else altogether */
  unknown: number[];
}

function options(s: Seen): Options {
  if (s.fixed) return { parts: [s.fixed], weight: TRUST.map(() => [1]), unknown: TRUST.map(() => 0) };
  const seen = s.colors.join();
  const best = s.counts[0]?.n ?? s.guess ?? s.looks[0]?.n ?? 0;
  const counted = new Map(s.counts.map((c) => [c.n, c]));
  const byPhone = (n: number): Part[] | null => {
    if (s.colors.length < 2) return [{ color: s.colors[0], n }];
    const runs = counted.get(n)?.runs;
    if (runs?.length === s.colors.length) return s.colors.map((color, i) => ({ color, n: runs[i] }));
    const other = s.counts.find((c) => c.runs.length === s.colors.length);
    return other ? resize(s.colors.map((color, i) => ({ color, n: other.runs[i] })), n) : null;
  };
  const parts: Part[][] = [];
  const add = (list: Part[] | null) => {
    if (list?.length && list.every((p) => p.n >= 1) && !parts.some((o) => same(o, list))) parts.push(list);
  };
  const numbers = new Set([...s.counts.map((c) => c.n), ...s.looks.map((l) => l.n)]);
  // nothing measured: the first guess, and everything around it
  if (!s.counts.length && best) for (let d = -3; d <= 3; d++) numbers.add(best + d);
  for (const n of numbers) if (n > 0) add(byPhone(n));
  // the same chips in other colours, where the light leaves that open
  const tinted = new Map((s.tints ?? []).filter((c) => c.colors.length === s.colors.length).map((c) => [c.colors.join(), c.p]));
  for (const c of s.tints ?? []) {
    if (c.colors.length !== s.colors.length || c.colors.join() === seen || c.p < 0.005) continue;
    for (const n of numbers) add(n > 0 ? (byPhone(n)?.map((p, i) => ({ ...p, color: c.colors[i] })) ?? null) : null);
  }
  // colours, or a border between them, that only a closer look has seen
  for (const l of s.looks) {
    if (!l.parts.length) continue;
    add(l.parts);
    if (colorsOf(l.parts) !== seen) for (const n of numbers) add(resize(l.parts, n));
  }

  // what does not depend on how good the phone is
  const base = parts.map((list) => {
    const n = chipsIn(list);
    const colors = colorsOf(list);
    let p = tinted.has(colors) ? 0.97 * Math.max(0.003, tinted.get(colors)!) : colors === seen ? (s.hidden ? 0.45 : 0.97) : 0.05;
    const mine = byPhone(n);
    if (list.length > 1 && colors === seen && mine) p *= same(mine, list) ? 0.9 : 0.1;
    for (const l of s.looks) {
      p *= near(l.even ? LOOK_EVEN : LOOK_ODD, l.n - n);
      if (!l.parts.length) continue;
      p *= colorsOf(l.parts) === colors ? 0.95 : 0.05;
      if (l.n === n && list.length > 1 && colorsOf(l.parts) === colors) p *= same(l.parts, list) ? 0.9 : 0.1;
    }
    return p;
  });
  let unknown = 0.01 + (s.clear ? 0 : 0.05) + (s.hidden ? 0.45 : 0);
  for (const l of s.looks) unknown *= s.hidden && colorsOf(l.parts) === seen ? 0.001 : 0.004;
  return {
    parts,
    weight: TRUST.map((level) => {
      const trust = s.counts.length ? level * (s.clear ? 1 : 0.6) * (s.steep ? 0.85 : 1) : 0;
      return parts.map((list, i) => {
        const n = chipsIn(list);
        return base[i] * (trust * (counted.get(n)?.p ?? 0) + (1 - trust) * near(NEAR, n - best));
      });
    }),
    unknown: TRUST.map(() => unknown),
  };
}

export interface Verdict {
  /** what to take for every stack, how likely it is, and what else it could be; `own` is
      how likely it was before the money had its say */
  stacks: { parts: Part[]; p: number; own: number; looks: number; other: Reading[] }[];
  /** there was money to hold them against, and they add up to it */
  total: boolean;
  fits: boolean;
  /** how likely it is that the phone is as good at this as it should be */
  faith: number;
  /** how likely it is that every single one of them is right */
  all: number;
}

/**
 * The sum is off by `gap` (what is missing). Is there a stack for which the second thing the
 * phone saw would close exactly this gap? Then that is where to look first.
 */
export function suspect(seen: Seen[], taken: Part[][], chips: ScanChip[], gap: number): number | null {
  let best = 0.0005; // less than that is not a doubt, it is noise
  let at: number | null = null;
  seen.forEach((s, k) => {
    if (s.fixed || !taken[k]?.length) return;
    const now = unitsOf(taken[k], chips);
    const closes = (parts: Part[], p: number) => {
      if (p > best && key(unitsOf(parts, chips) - now) === key(gap)) {
        best = p;
        at = k;
      }
    };
    const colors = taken[k].map((p) => p.color);
    for (const c of s.counts) if (c.runs.length === colors.length) closes(colors.map((color, i) => ({ color, n: c.runs[i] })), c.p);
    for (const c of s.tints ?? []) if (c.colors.length === colors.length) closes(taken[k].map((p, i) => ({ color: c.colors[i], n: p.n })), c.p);
  });
  return at;
}

/** the sums of money are compared as whole thousandths of a chip point */
const key = (units: number) => Math.round(units * 1000);
/** chance that a table that was NOT counted right hits the right sum all the same */
const LUCK = 1 / 150;

/**
 * All stacks of the round together, held against the money on the table.
 *
 * `total.trust` is how sure it is that this money really is all in the photos: chips can
 * be in the pot, on the floor, or behind a glass. If the counts cannot be brought to the
 * sum without believing something unlikely, then that is what must have happened, and the
 * counts are left as they were instead of being bent until they fit.
 */
export function weighTable(
  seen: Seen[],
  chips: ScanChip[],
  total: { units: number; trust: number } | null,
  theories: number[] = PRIOR,
): Verdict {
  const all = seen.map(options);
  const worth = all.map((o) => o.parts.map((p) => key(unitsOf(p, chips))));
  const goal = total ? key(total.units) : 0;
  // each theory plays the whole table through and is judged by how well it explains it
  const played = theories.map((prior, t) => {
    let explains = Math.log(prior + 1e-12);
    const table = all.map((o) => {
      const mass = o.weight[t].reduce((a, b) => a + b, o.unknown[t]);
      explains += Math.log(mass + 1e-300);
      return { p: o.weight[t].map((w) => w / mass), unknown: o.unknown[t] / mass };
    });
    const out = total && all.length && all.every((o) => o.parts.length) ? against(table, worth, goal, total.trust) : null;
    if (out) explains += Math.log(out.luck);
    return { explains, own: table.map((s) => s.p), p: out?.p ?? table.map((s) => s.p), pick: out?.pick ?? null, all: out?.all ?? ((pick: number[]) => pick.reduce((q, r, i) => q * (table[i].p[r] ?? 0), 1)) };
  });
  const best = played.reduce((k, a, i) => (a.explains > played[k].explains ? i : k), 0);
  const share = played.map((a) => Math.exp(a.explains - played[best].explains));
  const sum = share.reduce((a, b) => a + b, 0);
  const mean = (of: 'p' | 'own') => all.map((o, i) => o.parts.map((_, r) => played.reduce((s, a, t) => s + (a[of][i][r] * share[t]) / sum, 0)));
  const p = mean('p');
  const own = mean('own');
  const top = (list: number[]) => list.reduce((k, v, i) => (v > list[k] ? i : k), 0);
  const pick = played[best].pick ?? p.map(top);
  return {
    stacks: all.map((o, i) => ({
      parts: o.parts[pick[i]] ?? [],
      p: p[i][pick[i]] ?? 0,
      own: own[i][pick[i]] ?? 0,
      looks: seen[i].fixed ? 1 : seen[i].looks.length,
      other: o.parts.map((parts, r) => ({ parts, p: p[i][r] })).filter((r, k) => k !== pick[i] && r.p > 0.02).sort((a, b) => b.p - a.p),
    })),
    total: !!total,
    fits: !!total && pick.reduce((s, r, i) => s + (worth[i][r] ?? 0), 0) === goal,
    faith: share[0] / sum,
    all: played.reduce((s, a, t) => s + (share[t] / sum) * a.all(pick), 0),
  };
}

/** One theory, held against the sum: every reading's chance, the likeliest way to the sum, and how lucky the sum would be. */
function against(table: { p: number[]; unknown: number }[], worth: number[][], goal: number, trust: number) {
  const n = table.length;
  /* Every sum the first i stacks can have, with its probability and the likeliest way to
     get there. Then the same from the other end, and any stack can be judged by what all
     the others leave for it. */
  type Way = { p: number; top: number; from: number; r: number };
  const ahead: Map<number, Way>[] = [new Map([[0, { p: 1, top: 1, from: 0, r: -1 }]])];
  const behind: Map<number, { p: number }>[] = Array.from({ length: n + 1 }, () => new Map());
  for (let i = 0; i < n; i++) {
    const next = new Map<number, Way>();
    for (const [sum, way] of ahead[i]) {
      table[i].p.forEach((p, r) => {
        if (p < 5e-4) return;
        const s = sum + worth[i][r];
        const top = way.top * p;
        const had = next.get(s);
        if (!had) next.set(s, { p: way.p * p, top, from: sum, r });
        else {
          had.p += way.p * p;
          if (top > had.top) Object.assign(had, { top, from: sum, r });
        }
      });
    }
    ahead.push(lean(next));
  }
  const end = ahead[n].get(goal);
  const right = trust * (end?.p ?? 0);
  const wrong = (1 - trust * table.reduce((p, s) => p * (1 - s.unknown), 1)) * LUCK;
  const believe = right / (right + wrong);
  const alone = table.map((s) => s.p);
  /** the chance that this very combination is the right one */
  const all = (pick: number[]) => {
    const p = pick.reduce((q, r, i) => q * (table[i].p[r] ?? 0), 1);
    const fits = pick.reduce((s, r, i) => s + worth[i][r], 0) === goal;
    return (end && fits ? (believe * p) / end.p : 0) + (1 - believe) * p;
  };
  if (!end || !(believe > 1e-3)) return { p: alone, pick: null, luck: right + wrong, all };

  behind[n].set(0, { p: 1 });
  for (let i = n - 1; i >= 0; i--) {
    for (const [sum, way] of behind[i + 1]) {
      table[i].p.forEach((p, r) => {
        if (p < 5e-4) return;
        const s = sum + worth[i][r];
        const had = behind[i].get(s);
        if (had) had.p += way.p * p;
        else behind[i].set(s, { p: way.p * p });
      });
    }
    lean(behind[i]);
  }
  const p = table.map((s, i) => s.p.map((own, r) => {
    if (own < 5e-4) return (1 - believe) * own;
    let rest = 0;
    for (const [sum, way] of ahead[i]) rest += way.p * (behind[i + 1].get(goal - sum - worth[i][r])?.p ?? 0);
    return believe * Math.min(1, (rest * own) / end.p) + (1 - believe) * own;
  }));
  if (believe < 0.5) return { p, pick: null, luck: right + wrong, all };
  const pick: number[] = [];
  for (let i = n, sum = goal; i > 0; i--) {
    const way = ahead[i].get(sum)!;
    pick.unshift(way.r);
    sum = way.from;
  }
  return { p, pick, luck: right + wrong, all };
}

/** Forget the sums nobody believes in: twenty stacks would otherwise have thousands of them. */
function lean<T extends { p: number }>(sums: Map<number, T>): Map<number, T> {
  let most = 0;
  for (const w of sums.values()) most = Math.max(most, w.p);
  for (const [s, w] of sums) if (w.p < most * 1e-5) sums.delete(s);
  return sums;
}
