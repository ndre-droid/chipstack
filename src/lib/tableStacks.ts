import type { Denomination, SessionConfig } from '../types';
import { startingStackOf } from './startingStack';
import { chipsFor, chipsSince, MAX_SEEN_PILE, pilesOf, pileSpots, type ChipCount } from './chipPiles';
import { chipsRound, type Seat, type TableFit } from './tableFit';

/** What everybody was dealt, as chips; nothing where the set cannot make the buy-in. */
export function dealtStack(denominations: Denomination[], session: SessionConfig, unit: number): ChipCount[] {
  try {
    const s = startingStackOf(denominations, session, unit);
    return s.denomsUsed.map((d) => ({ value: d.value, n: s.counts[d.id] || 0 })).filter((c) => c.n > 0);
  } catch {
    return [];
  }
}

/** The case shows what is dealt from first, not every colour somebody owns. */
export function caseOrder<K extends { value: number }>(kinds: K[], base: ChipCount[]): K[] {
  const used = new Set(base.map((b) => b.value));
  return [...kinds.filter((k) => used.has(k.value)), ...kinds.filter((k) => !used.has(k.value))];
}

/** The chips that may lie on the drawn table: everything from the smallest one that is dealt,
 *  each value once. */
export function kindsOnTable(denominations: Denomination[], base: ChipCount[]) {
  const least = base[0]?.value ?? 0;
  const seen = new Set<number>();
  return denominations
    .filter((d) => d.enabled && d.value >= least && d.value > 0 && !seen.has(d.value) && seen.add(d.value))
    .sort((a, b) => a.value - b.value)
    .map((d) => ({ value: d.value, color: d.color, accent: d.accent }));
}

/** What lies in front of everybody, and where. `units` null: nothing, and no place kept.
 *  `seen`: what was counted there chip by chip, if it was. */
export function stacksRound(units: (number | null)[], base: ChipCount[], values: number[], fit: TableFit | null, seats: (Seat | undefined)[], seen: (ChipCount[] | undefined)[] = []) {
  const n = units.length;
  const room = n <= 6 ? 6 : 4;
  const piles = units.map((u, i) => {
    if (u === null) return [];
    const known = seen[i] && chipsSince(seen[i], u, base, values, room);
    return known ? pilesOf(known, MAX_SEEN_PILE, room) : pilesOf(chipsFor(u, base, values, n > 8 ? 24 : undefined), undefined, room);
  });
  const round = seats.filter((s): s is Seat => !!s);
  // somebody with nothing left still has a place where chips would go
  const at = fit && round.length === n ? chipsRound(fit, round, piles.map((x) => pileSpots(Math.max(1, x.length)))) : [];
  return piles.map((p, i) => ({ piles: p, at: at[i] ?? { x: 0, z: 0 } }));
}
