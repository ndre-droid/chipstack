/**
 * Chip-distribution optimizer (the "Optimierer" tab).
 *
 * Only ratios matter here: every figure is relative to the big blind. Nothing in
 * this file knows about money, buy-ins or the session — it reads the chip
 * inventory (values + how many of each are owned) and brute-forces every starting
 * stack that fits the constraints, then scores them.
 *
 * Search space: up to MAX_SORTS chip values, the smallest of which is the small
 * blind (or the only blind, in 'bb' mode), every consecutive pair at most ×MAX_FACTOR apart, at least MIN_SMALLEST of
 * the SB chip, at most `maxPerPlayer` chips in total, and never more of a value than
 * the inventory holds for `players` identical stacks.
 */

/**
 * What a stack is judged on. Each part is 0..1; the score is the weighted sum.
 *  depth   closeness to the target depth in BB
 *  bigChip the largest chip is worth at most BIG_CHIP_MAX_BB (more = needs change for every bet)
 *  small   enough of the smallest chip to post blinds and make change (SMALL_TARGET per player)
 *  change  share of 2..20 BB bets the stack can pay exactly
 *  usage   share of the per-player chip allowance used
 */
export interface Weights {
  depth: number;
  bigChip: number;
  small: number;
  change: number;
  usage: number;
}
/** Default: playability first — no oversized chips, enough small ones, then depth. */
export const PLAYABLE: Weights = { depth: 0.35, bigChip: 0.25, small: 0.2, change: 0.15, usage: 0.05 };
/** The original spec (w1/w2/w3 = 0.5/0.4/0.1), kept for comparison and its test. */
export const CLASSIC: Weights = { depth: 0.5, bigChip: 0, small: 0, change: 0.4, usage: 0.1 };
export const BIG_CHIP_MAX_BB = 20;
export const SMALL_TARGET = 8;

/** 'sbbb' = small + big blind (BB = 2 × smallest chip); 'bb' = one blind only, worth the smallest chip. */
export type BlindMode = 'sbbb' | 'bb';
export const bbOf = (unit: number, mode: BlindMode = 'sbbb') => (mode === 'bb' ? unit : 2 * unit);
/** blinds paid per orbit, in smallest-chip units */
const orbitUnits = (mode: BlindMode) => (mode === 'bb' ? 1 : 3);
/** bets checked for exact change: 2..20 BB in steps of the smallest chip, as multiples of it */
const ladderRange = (mode: BlindMode) => {
  const perBB = mode === 'bb' ? 1 : 2;
  return { lo: 2 * perBB, hi: 20 * perBB };
};

export const MAX_SORTS = 4;
export const MAX_FACTOR = 5;
export const MIN_SMALLEST = 4;

export interface OptChip {
  id: string;
  value: number;
  /** total owned */
  count: number;
}

export interface OptInput {
  chips: OptChip[];
  players: number;
  maxPerPlayer: number;
  /** the smallest chip = the small blind (or THE blind in 'bb' mode) */
  sb: number;
  targetBB: number;
  blindMode?: BlindMode;
  weights?: Weights;
  /** fixed count per player for a chip id (0 = never use it) */
  locks?: Record<string, number>;
  topN?: number;
  /** language of the reasons/warnings (default German, the tab's original) */
  lang?: 'de' | 'en';
}

export interface OptLine {
  id: string;
  value: number;
  count: number;
}

export interface OptDistribution {
  lines: OptLine[];
  total: number;
  chips: number;
  stackBB: number;
  score: number;
  /** each criterion 0..1, before weighting */
  parts: Weights;
  /** value of the largest chip in BB */
  bigChipBB: number;
  /** bets (in chip value) between 2 and 20 BB that this stack cannot pay exactly */
  unpayable: number[];
}

export interface OptResult {
  sb: number;
  bb: number;
  top: OptDistribution[];
  /** why nothing fits — concrete, one line per failed constraint */
  reasons: string[];
  /** non-fatal: locks that were ignored etc. */
  warnings: string[];
  evaluated: number;
}

const gcd = (a: number, b: number): number => {
  a = Math.abs(a);
  b = Math.abs(b);
  while (b) [a, b] = [b, a % b];
  return a;
};

/** Values may be non-integers in theory (0.5 chips); scale to integers for gcd/DP. */
const SCALE = 100;
const toInt = (v: number) => Math.round(v * SCALE);

export function feelLabel(stackBB: number): 'Push/Fold' | 'Mittel' | 'Solide' | 'Tief' {
  if (stackBB < 20) return 'Push/Fold';
  if (stackBB < 60) return 'Mittel';
  if (stackBB <= 100) return 'Solide';
  return 'Tief';
}

/** hands a player survives by folding every hand: stack / (blinds per orbit / players) */
export function handsUntilBroke(stack: number, sb: number, players: number, mode: BlindMode = 'sbbb'): number {
  return stack / ((orbitUnits(mode) * sb) / players);
}

export interface TourneyLevel {
  level: number;
  sb: number;
  bb: number;
  stackBB: number;
}

/** n blind levels, each ×2 of the one before, with the starting stack's depth. */
export function tourneyLevels(stack: number, sb: number, n = 5, mode: BlindMode = 'sbbb'): TourneyLevel[] {
  return Array.from({ length: n }, (_, i) => {
    const s = sb * 2 ** i;
    const b = bbOf(s, mode);
    return { level: i + 1, sb: mode === 'bb' ? 0 : s, bb: b, stackBB: stack / b };
  });
}

/**
 * Rough minutes until an average starting stack is below 10 BB, if blinds double
 * every level. Ignores chips moving between players — an estimate, not a forecast.
 */
export function minutesUntilShort(stackBB: number, levelMinutes: number): number {
  if (stackBB < 10) return 0;
  const levels = Math.floor(Math.log2(stackBB / 10)) + 1;
  return levels * levelMinutes;
}

/** Every bet from 2 to 20 BB (step = smallest chip) that `lines` cannot pay exactly. */
export function unpayableBets(lines: OptLine[], sb: number, mode: BlindMode = 'sbbb'): number[] {
  const { lo, hi } = ladderRange(mode);
  const g = lines.reduce((acc, l) => gcd(acc, toInt(l.value)), toInt(sb));
  const M = (hi * toInt(sb)) / g;
  let reach = new Uint8Array(M + 1);
  reach[0] = 1;
  for (const l of lines) {
    const v = toInt(l.value) / g;
    const next = reach.slice();
    for (let j = 1; j <= l.count && j * v <= M; j++) {
      for (let a = j * v; a <= M; a++) if (reach[a - j * v]) next[a] = 1;
    }
    reach = next;
  }
  const out: number[] = [];
  for (let k = lo; k <= hi; k++) if (!reach[(k * toInt(sb)) / g]) out.push(k * sb);
  return out;
}

const fmt = (v: number) => String(v);

/* Reasons and warnings, both languages. Kept next to the engine because the
   wording names the exact constraint that failed. */
type MsgVars = Record<string, string | number>;
const MSG: Record<'de' | 'en', Record<string, string>> = {
  de: {
    blind: 'Blind',
    small: 'Small Blind',
    lockIgnored: 'Lock auf {v} ignoriert: kleiner als der {blind} ({sb}).',
    noSbChip: 'Kein {sb}er-Chip im Inventar — der kleinste Chip muss dem {blind} entsprechen.',
    maxPP: 'Max. {max} Chips pro Person — es braucht mindestens {min} Stück vom kleinsten Chip ({sb}).',
    fewSb: 'Zu wenige {sb}er im Inventar für {players} Spieler à {min} Stück (vorhanden {have}, nötig {need}).',
    sbLock: 'Lock {n}× {sb} verletzt die Mindestanzahl von {min} Stück vom kleinsten Chip.',
    lockInv: 'Lock {n}× {v}: für {players} Spieler nötig {need}, im Inventar nur {have}.',
    lockSum: 'Gelockte Chips (+ Mindest-{sb}er) ergeben {sum} Stück — mehr als die {max} pro Person.',
    lockSorts: '{n} Sorten gelockt — erlaubt sind max. {max}.',
    factor: 'Faktor-Constraint: von {sb} aus gibt es keine Kette (max. ×{f} je Stufe, max. {sorts} Sorten) zu den gelockten Werten {vals}.',
    none: 'Keine Verteilung erfüllt alle Constraints gleichzeitig (Inventar, Locks, Max. pro Person).',
  },
  en: {
    blind: 'blind',
    small: 'small blind',
    lockIgnored: 'Lock on {v} ignored: smaller than the {blind} ({sb}).',
    noSbChip: 'No {sb} chip in the inventory — the smallest chip has to equal the {blind}.',
    maxPP: 'Max. {max} chips per person — at least {min} of the smallest chip ({sb}) are needed.',
    fewSb: 'Too few {sb}s in the inventory for {players} players at {min} each (have {have}, need {need}).',
    sbLock: 'Lock {n}× {sb} breaks the minimum of {min} of the smallest chip.',
    lockInv: 'Lock {n}× {v}: {players} players need {need}, the inventory has only {have}.',
    lockSum: 'Locked chips (+ minimum {sb}s) add up to {sum} — more than the {max} per person.',
    lockSorts: '{n} chip types locked — at most {max} are allowed.',
    factor: 'Factor rule: from {sb} there is no chain (max ×{f} per step, max {sorts} types) to the locked values {vals}.',
    none: 'No distribution meets every constraint at once (inventory, locks, max per person).',
  },
};
const msgOf = (lang: 'de' | 'en') => (key: string, vars: MsgVars = {}) =>
  MSG[lang][key].replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? `{${k}}`));

export function optimize(input: OptInput): OptResult {
  const { players, maxPerPlayer, sb, targetBB } = input;
  const mode = input.blindMode ?? 'sbbb';
  const W = input.weights ?? PLAYABLE;
  const m = msgOf(input.lang ?? 'de');
  const blindName = m(mode === 'bb' ? 'blind' : 'small');
  const locks = input.locks ?? {};
  const topN = input.topN ?? 3;
  const bb = bbOf(sb, mode);
  const { lo: betLo, hi: betHi } = ladderRange(mode);
  const betCount = betHi - betLo + 1;
  const reasons: string[] = [];
  const warnings: string[] = [];
  const res = (top: OptDistribution[], evaluated = 0): OptResult => ({ sb, bb, top, reasons, warnings, evaluated });

  // one entry per value (two chip types with the same value would only double the search)
  const byValue = new Map<number, OptChip>();
  for (const c of input.chips) {
    if (c.count <= 0 || c.value <= 0) continue;
    const prev = byValue.get(c.value);
    if (!prev || locks[c.id] !== undefined) byValue.set(c.value, c);
  }
  const all = [...byValue.values()].sort((a, b) => a.value - b.value);

  for (const c of input.chips) {
    if (locks[c.id] !== undefined && c.value < sb && locks[c.id] > 0)
      warnings.push(m('lockIgnored', { v: fmt(c.value), blind: blindName, sb: fmt(sb) }));
  }

  const cands = all.filter((c) => c.value >= sb);
  const sbChip = cands.find((c) => c.value === sb);
  if (!sbChip) {
    reasons.push(m('noSbChip', { sb: fmt(sb), blind: blindName }));
    return res([]);
  }

  const capOf = (c: OptChip) => Math.floor(c.count / players);
  const lockOf = (c: OptChip): number | undefined => locks[c.id];

  // ---- pre-checks: say exactly which constraint fails ----
  if (maxPerPlayer < MIN_SMALLEST)
    reasons.push(m('maxPP', { max: maxPerPlayer, min: MIN_SMALLEST, sb: fmt(sb) }));
  if (sbChip.count < MIN_SMALLEST * players)
    reasons.push(m('fewSb', { sb: fmt(sb), players, min: MIN_SMALLEST, have: sbChip.count, need: MIN_SMALLEST * players }));
  const sbLock = lockOf(sbChip);
  if (sbLock !== undefined && sbLock < MIN_SMALLEST)
    reasons.push(m('sbLock', { n: sbLock, sb: fmt(sb), min: MIN_SMALLEST }));

  const lockedUsed = cands.filter((c) => (lockOf(c) ?? 0) > 0);
  for (const c of lockedUsed) {
    const n = lockOf(c)!;
    if (n * players > c.count)
      reasons.push(m('lockInv', { n, v: fmt(c.value), players, need: n * players, have: c.count }));
  }
  const lockedSum = lockedUsed.reduce((s, c) => s + lockOf(c)!, 0) + (sbLock === undefined ? MIN_SMALLEST : 0);
  if (lockedUsed.length && lockedSum > maxPerPlayer)
    reasons.push(m('lockSum', { sb: fmt(sb), sum: lockedSum, max: maxPerPlayer }));
  const lockedSorts = new Set([sbChip.id, ...lockedUsed.map((c) => c.id)]).size;
  if (lockedSorts > MAX_SORTS) reasons.push(m('lockSorts', { n: lockedSorts, max: MAX_SORTS }));
  if (reasons.length) return res([]);

  // ---- search ----
  const usable = cands.filter((c) => c === sbChip || (lockOf(c) !== 0 && capOf(c) >= 1));
  const required = new Set(lockedUsed.map((c) => c.id));
  const top: OptDistribution[] = [];
  let evaluated = 0;
  let subsetsTried = 0;
  const sbI = toInt(sb);
  const isTargetFor = (g: number, M: number) => {
    const t = new Uint8Array(M + 1);
    for (let k = betLo; k <= betHi; k++) t[(k * sbI) / g] = 1;
    return t;
  };

  const push = (subset: OptChip[], counts: number[], total: number, chips: number, payable: number) => {
    const stackBB = total / bb;
    const bigChipBB = subset[subset.length - 1].value / bb;
    const parts: Weights = {
      depth: Math.max(0, 1 - Math.abs(stackBB - targetBB) / targetBB),
      bigChip: bigChipBB <= BIG_CHIP_MAX_BB ? 1 : BIG_CHIP_MAX_BB / bigChipBB,
      small: Math.min(1, counts[0] / SMALL_TARGET),
      change: payable / betCount,
      usage: chips / maxPerPlayer,
    };
    const score =
      W.depth * parts.depth + W.bigChip * parts.bigChip + W.small * parts.small + W.change * parts.change + W.usage * parts.usage;
    if (top.length >= topN && score <= top[top.length - 1].score) return;
    const lines = subset.map((c, i) => ({ id: c.id, value: c.value, count: counts[i] }));
    const d: OptDistribution = {
      lines,
      total,
      chips,
      stackBB,
      score,
      parts,
      bigChipBB,
      unpayable: [],
    };
    top.push(d);
    top.sort((a, b) => b.score - a.score || a.chips - b.chips);
    if (top.length > topN) top.pop();
  };

  const searchSubset = (subset: OptChip[]) => {
    subsetsTried++;
    const k = subset.length;
    const g = subset.reduce((acc, c) => gcd(acc, toInt(c.value)), sbI);
    const M = (betHi * sbI) / g;
    const isT = isTargetFor(g, M);
    const v = subset.map((c) => toInt(c.value) / g);
    const lo = subset.map((c, i) => lockOf(c) ?? (i === 0 ? MIN_SMALLEST : 1));
    const hi = subset.map((c) => lockOf(c) ?? capOf(c));
    // minimum chips still owed to levels after i
    const minAfter = new Array(k + 1).fill(0);
    for (let i = k - 1; i >= 0; i--) minAfter[i] = minAfter[i + 1] + lo[i];
    if (minAfter[0] > maxPerPlayer) return;
    const counts = new Array(k).fill(0);

    const rec = (i: number, base: Uint8Array, basePay: number, left: number, total: number, chips: number) => {
      const maxC = Math.min(hi[i], left - minAfter[i + 1]);
      if (maxC < lo[i]) return;
      const cur = base.slice();
      let pay = basePay;
      const vi = v[i];
      for (let j = 1; j <= maxC; j++) {
        const off = j * vi;
        if (off <= M) {
          for (let a = M; a >= off; a--) {
            if (!cur[a] && base[a - off]) {
              cur[a] = 1;
              if (isT[a]) pay++;
            }
          }
        }
        if (j < lo[i]) continue;
        counts[i] = j;
        const t = total + j * subset[i].value;
        if (i === k - 1) {
          evaluated++;
          push(subset, counts.slice(), t, chips + j, pay);
        } else {
          rec(i + 1, cur, pay, left - j, t, chips + j);
        }
      }
    };
    const start = new Uint8Array(M + 1);
    start[0] = 1;
    rec(0, start, 0, maxPerPlayer, 0, 0);
  };

  // subsets: start at the SB chip, climb by at most ×MAX_FACTOR, include every lock
  const chain: OptChip[] = [sbChip];
  const walk = (from: number) => {
    const last = chain[chain.length - 1];
    if ([...required].every((id) => chain.some((c) => c.id === id))) searchSubset(chain.slice());
    if (chain.length >= MAX_SORTS) return;
    for (let n = from; n < usable.length; n++) {
      const c = usable[n];
      if (c.value <= last.value) continue;
      if (c.value > last.value * MAX_FACTOR) break;
      // a skipped required chip can never be added later (values only climb)
      const skipsRequired = usable.slice(from, n).some((s) => required.has(s.id));
      if (skipsRequired) break;
      chain.push(c);
      walk(n + 1);
      chain.pop();
    }
  };
  walk(usable.indexOf(sbChip) + 1);

  if (!top.length) {
    if (!subsetsTried && required.size) {
      const lockedVals = lockedUsed.map((c) => fmt(c.value)).join(', ');
      reasons.push(
        m('factor', { sb: fmt(sb), f: MAX_FACTOR, sorts: MAX_SORTS, vals: lockedVals }),
      );
    } else {
      reasons.push(m('none'));
    }
  }
  for (const d of top) d.unpayable = unpayableBets(d.lines, sb, mode);
  return res(top, evaluated);
}

export interface AutoSbRow {
  sb: number;
  result: OptResult;
}

/** Runs the optimizer once per available value as SB; best first, infeasible last. */
export function optimizeAllSb(input: Omit<OptInput, 'sb'>): AutoSbRow[] {
  const values = [...new Set(input.chips.filter((c) => c.count > 0).map((c) => c.value))].sort((a, b) => a - b);
  const rows = values.map((sb) => ({ sb, result: optimize({ ...input, sb }) }));
  return rows.sort((a, b) => (b.result.top[0]?.score ?? -1) - (a.result.top[0]?.score ?? -1));
}

export interface ColorUp {
  value: number;
  /** 1-based level from which this chip is no longer needed to post the small blind */
  level: number;
}

/**
 * When each chip can leave the table in a doubling blind structure: a chip is no
 * longer needed once the small blind is a whole multiple of the next-larger chip in
 * the stack. Only levels within `levels` are reported.
 */
export function colorUps(lines: OptLine[], sb: number, levels = 5): ColorUp[] {
  const vals = [...lines.map((l) => l.value)].sort((a, b) => a - b);
  const out: ColorUp[] = [];
  for (let i = 0; i < vals.length - 1; i++) {
    const next = vals[i + 1];
    for (let l = 0; l < levels; l++) {
      if (toInt(sb * 2 ** l) % toInt(next) === 0) {
        out.push({ value: vals[i], level: l + 1 });
        break;
      }
    }
  }
  return out;
}

/** The bets the change check looks at, in smallest-chip steps from 2 BB to 20 BB. */
export function betLadder(sb: number, mode: BlindMode = 'sbbb'): number[] {
  const { lo, hi } = ladderRange(mode);
  return Array.from({ length: hi - lo + 1 }, (_, i) => (lo + i) * sb);
}
