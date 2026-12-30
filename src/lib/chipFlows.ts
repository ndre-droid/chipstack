/**
 * Who gave chips to whom?
 *
 * Every screen that shows the table only ever gets the table as it is NOW: the phone from
 * its own store, the TV from the cloud. This works out from the two pictures, before and
 * after, what has been moved in between, so that chips can be seen travelling: a rebuy
 * comes out of the case, a cash-out goes back into it, a pot goes from the loser to the
 * winner. Whoever changed it (a finger on the table, the list, "Undo", the television)
 * does not matter, and nobody has to say so.
 *
 * Pure: chipFlows.test.ts.
 */
export interface FlowRow {
  id: string;
  chips?: number;
  buyIn?: number;
  cashOut?: number;
  out?: boolean;
}

/** the case the chips come out of */
export const BANK = 'bank';

export interface Flow {
  from: string;
  to: string;
  /** chip units */
  units: number;
  kind: 'buyin' | 'cashout' | 'pot';
}

const held = (r?: FlowRow) => (r && !r.out ? Math.max(0, r.chips || 0) : 0);

/** `loose`: a whole stretch of the evening lies between the two (lib/nightFilm), so what some
 *  have lost others have won, however many they are. */
export function flowsBetween(before: FlowRow[], after: FlowRow[], unitValue: number, loose = false): Flow[] {
  const old = new Map(before.map((r) => [r.id, r]));
  const now = new Map(after.map((r) => [r.id, r]));
  const unit = unitValue || 0.01;
  const flows: Flow[] = [];
  /** what is left of a change in somebody's chips once money has explained its part */
  const rest = new Map<string, number>();

  for (const id of new Set([...old.keys(), ...now.keys()])) {
    const a = old.get(id);
    const b = now.get(id);
    let d = held(b) - held(a);
    if (!d) continue;
    const paid = Math.round(((b?.buyIn || 0) - (a?.buyIn || 0)) / unit);
    const taken = Math.round(((b?.cashOut || 0) - (a?.cashOut || 0)) / unit);
    if (!a || !b) {
      // sat down, or was taken off the list: all of it from or to the case
      flows.push(d > 0 ? { from: BANK, to: id, units: d, kind: 'buyin' } : { from: id, to: BANK, units: -d, kind: 'cashout' });
      continue;
    }
    if (d > 0 && paid > 0) {
      const u = Math.min(d, paid);
      flows.push({ from: BANK, to: id, units: u, kind: 'buyin' });
      d -= u;
    } else if (d < 0 && (taken > 0 || paid < 0)) {
      // paid out, or a buy-in taken back ("Undo")
      const u = taken > 0 ? -d : Math.min(-d, -paid);
      flows.push({ from: id, to: BANK, units: u, kind: 'cashout' });
      d += u;
    } else if (d > 0 && taken < 0) {
      flows.push({ from: BANK, to: id, units: d, kind: 'buyin' });
      d = 0;
    }
    if (d) rest.set(id, d);
  }

  /* What nobody paid for has come from somebody else, but only if it adds up: five stacks
     counted one after the other are corrections, not a pot. */
  const losers = [...rest].filter(([, d]) => d < 0).map(([id, d]) => ({ id, u: -d })).sort((a, b) => b.u - a.u);
  const winners = [...rest].filter(([, d]) => d > 0).map(([id, d]) => ({ id, u: d })).sort((a, b) => b.u - a.u);
  const lost = losers.reduce((s, x) => s + x.u, 0);
  const won = winners.reduce((s, x) => s + x.u, 0);
  const isPot = losers.length > 0 && winners.length > 0 && (losers.length === 1 || winners.length === 1) && Math.abs(lost - won) < 0.5;
  if (isPot || loose) {
    for (const l of losers) {
      for (const w of winners) {
        const u = Math.min(l.u, w.u);
        if (u <= 0) continue;
        flows.push({ from: l.id, to: w.id, units: u, kind: 'pot' });
        l.u -= u;
        w.u -= u;
      }
    }
  }
  return flows;
}
