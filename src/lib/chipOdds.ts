import { readLight, swatchesOf, type Edges, type Known, type Light, type Named } from './chipNames.ts';
import { tally, unitsOf, type Part, type ScanChip, type ScanColor } from './chipScan.ts';

/**
 * What to believe about a table full of stacks.
 *
 * Two witnesses can say something about a stack: the phone, which has looked at it (how many
 * chips: lib/seamEye, which ones: lib/chipNames), and the money on the table, which is known to
 * the cent. Neither is always right, and they are wrong in different ways, so nothing here
 * is a majority vote: everything a stack could be gets a probability, and the witnesses
 * multiply.
 *
 * The money is by far the stronger one. Twenty stacks that were each measured with "95 %
 * sure" are all right in only one round out of three - but if they add up to exactly what was
 * bought in, there is hardly any other way that can have happened.
 */

/** one way to read a stack, and how likely it is */
export interface Reading {
  parts: Part[];
  p: number;
}

/** everything that has been seen of one stack so far */
export interface Seen {
  /** how likely each number of chips is, and what every one of them looks like then */
  counts: ({ n: number; p: number } & Edges)[];
  /** nothing stands in front of it, and it is not cut off */
  clear: boolean;
  /** seen from so far above that the top face gets in the way of the count */
  steep: boolean;
  /** a person has typed or confirmed this: not up for discussion */
  fixed?: Part[];
}

/** everything a stack could be */
export interface Ways {
  list: {
    parts: Part[];
    n: number;
    /** how likely that number is */
    count: number;
    /** how likely these colours are, if it is that number */
    colours: number;
    /** chip by chip, from top to bottom */
    line: ScanColor[];
  }[];
  clear: boolean;
  steep: boolean;
  fixed?: Part[];
}

export interface Picture {
  light: Light;
  ways: Ways[];
  /** the likeliest number of chips of every stack, chip by chip */
  named: Named[];
}
/**
 * All stacks of one picture together: they stand in one light, and that light is only found
 * by looking at all of them at once.
 */
export function readPicture(seen: Seen[], chips: ScanChip[], known: Known[] = []): Picture {
  const light = readLight(seen.flatMap((s) => s.counts.slice(0, 1)), swatchesOf(chips), known);
  const named: Named[] = [];
  const ways = seen.map((s): Ways => {
    const list: Ways['list'] = [];
    s.counts.forEach((c, i) => {
      if (i && c.p < 0.002) return;
      const said = light.name(c);
      if (!i) named.push(said);
      for (const { colors, p } of said.lines) {
        const parts = tally(colors, chips);
        // the same chips in another order are the same money
        const old = list.find((w) => w.n === c.n && same(w.parts, parts));
        if (old) old.colours += p;
        else list.push({ parts, n: c.n, count: c.p, colours: p, line: colors });
      }
    });
    if (!s.counts.length) named.push({ lines: [], each: [], instead: [] });
    return { list, clear: s.clear, steep: s.steep, ...(s.fixed ? { fixed: s.fixed } : {}) };
  });
  return { light, ways, named };
}

/**
 * Is this stack counted, or does somebody have to look at it?
 *
 * With the money on its side a stack needs far less certainty of its own. One exception,
 * because the money cannot see one chip too many here and the same chip missing there: it may
 * only choose between things that were seen. A number hardly anybody believed in, taken to
 * make the table add up, is looked at first.
 */
export const isSure = (s: { p: number; own: number; other?: Reading[] }, round: Pick<Verdict, 'fits' | 'faith'>) =>
  round.fits ? s.p >= 0.88 && s.own >= 0.25 && round.faith > 0.5 : isClear(s.p, s.other?.[0]?.p);
/**
 * As sure as a stack has to be to go into the table without a question: there is hardly a
 * doubt, or what is left of it is spread so thin that no single question would settle it.
 * On the test tables nine out of ten stacks at this limit are right, and 97 of 100 of all
 * that lie above it (docs/superpowers/specs/2026-12-28-mixed-stacks.md).
 */
export const isClear = (p: number, next = 0) => p >= SURE || (p >= ALMOST && next < THIN);
const SURE = 0.85;
const ALMOST = 0.75;
const THIN = 0.1;
/** ...and with that many stacks, "every one of them quite sure" is still not "all of them" */
export const isDone = (v: Verdict) => v.stacks.every((s) => isSure(s, v)) && (!v.fits || v.all >= 0.9);

/**
 * How far the phone can be believed is not known: it was taught on rendered chips, not on the
 * ones on this table. So there are three theories, "it can do this", "it mostly can" and "it
 * is lost here", and the record with these very chips decides between them.
 */
const TRUST = [0.985, 0.85, 0.5];
const PRIOR = [0.9, 0.08, 0.02];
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

/** if the phone is lost: how likely it is to be off by 0, 1, 2 … chips (both directions make up 1) */
const NEAR = [0.3, 0.28, 0.05, 0.015, 0.005, 0.002];
const near = (d: number) => NEAR[Math.min(Math.abs(d), NEAR.length - 1)];
const same = (a: Part[], b: Part[]) => a.length === b.length && a.every((p, i) => p.color === b[i].color && p.n === b[i].n);

/** All ways to read one stack, with their weight under each of the theories. */
interface Options {
  parts: Part[][];
  /** [theory][reading], not made up to 1 yet */
  weight: number[][];
  /** the chance that it is something else altogether */
  unknown: number;
}

function options(s: Ways): Options {
  if (s.fixed) return { parts: [s.fixed], weight: TRUST.map(() => [1]), unknown: 0 };
  const best = s.list.reduce((a, w) => (w.count > a.count ? w : a), s.list[0])?.n ?? 0;
  return {
    parts: s.list.map((w) => w.parts),
    weight: TRUST.map((level) => {
      const trust = level * (s.clear ? 1 : 0.6) * (s.steep ? 0.9 : 1);
      return s.list.map((w) => w.colours * (trust * w.count + (1 - trust) * near(w.n - best)));
    }),
    unknown: 0.008 + (s.clear ? 0 : 0.05),
  };
}

export interface Verdict {
  /** what to take for every stack, how likely it is, and what else it could be; `own` is
      how likely it was before the money had its say */
  stacks: { parts: Part[]; p: number; own: number; other: Reading[] }[];
  /** there was money to hold them against, and they add up to it */
  total: boolean;
  fits: boolean;
  /** how likely it is that the phone is as good at this as it should be */
  faith: number;
  /** how likely it is that every single one of them is right */
  all: number;
}

/**
 * The sum is off by `gap` (what is missing). Is there a stack for which something else the
 * phone has seen would close exactly this gap? Then that is where to look first.
 */
export function suspect(ways: Ways[], taken: Part[][], chips: ScanChip[], gap: number): number | null {
  let best = 0.0005; // less than that is not a doubt, it is noise
  let at: number | null = null;
  ways.forEach((s, k) => {
    if (s.fixed || !taken[k]?.length) return;
    const now = unitsOf(taken[k], chips);
    for (const w of s.list) {
      const p = w.count * w.colours;
      if (p > best && key(unitsOf(w.parts, chips) - now) === key(gap)) {
        best = p;
        at = k;
      }
    }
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
  seen: Ways[],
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
      const mass = o.weight[t].reduce((a, b) => a + b, o.unknown);
      explains += Math.log(mass + 1e-300);
      return { p: o.weight[t].map((w) => w / mass), unknown: o.unknown / mass };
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
