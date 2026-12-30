import type { LedgerPlayer, TimelineEvent } from '../types.ts';
import type { FlowRow } from './chipFlows.ts';

/**
 * The evening as a film: how the table looked at every moment the app knows about.
 *
 * Nothing new has to be recorded for it. Who sat down, bought in and went is in the story of
 * the night (`timeline`), what everybody held is in the trail every count and every pot leaves
 * (`chipHistory`). The two are put on one string here, and components/NightFilm plays it on
 * the 3D table.
 *
 * The story knows names, not ids: whoever was renamed since is only seen where the trail has
 * them. The last picture is always the table as it stands, whatever is missing before, or
 * what everybody took home once they have all been paid.
 *
 * Pure: nightFilm.test.ts.
 */
export interface FilmRow extends FlowRow {
  /** sits at the table at all by now */
  here: boolean;
}

export interface FilmFrame {
  at: number;
  rows: FilmRow[];
  /** what was written down at this moment */
  events: TimelineEvent[];
}

/** things that belong to one moment: a pot and the trail point it leaves */
const TOGETHER_MS = 1500;
/** more pictures than this and nobody watches to the end */
export const FILM_MAX = 26;

export function nightFilm(ledger: LedgerPlayer[], timeline: TimelineEvent[], unitValue: number, max = FILM_MAX): FilmFrame[] {
  const unit = unitValue || 0.01;
  const units = (money: number) => Math.round(money / unit);
  const idOf = new Map<string, string>();
  for (const p of ledger) if (p.name && !idOf.has(p.name)) idOf.set(p.name, p.id);

  type Moment = { at: number; events: TimelineEvent[]; trail: Map<string, { chips: number; base?: number }> };
  const moments: Moment[] = [];
  const add = (at: number) => {
    const m: Moment = { at, events: [], trail: new Map() };
    moments.push(m);
    return m;
  };
  for (const e of timeline) if (e.kind !== 'level') add(e.at).events.push(e);
  for (const p of ledger) for (const c of p.chipHistory ?? []) add(c.at).trail.set(p.id, c);
  moments.sort((a, b) => a.at - b.at);

  const steps: Moment[] = [];
  for (const m of moments) {
    const last = steps[steps.length - 1];
    if (last && m.at - last.at <= TOGETHER_MS) {
      last.events.push(...m.events);
      m.trail.forEach((v, k) => last.trail.set(k, v));
    } else steps.push(m);
  }

  // somebody the story never saw sit down has been there from the start
  const joined = new Set(steps.flatMap((s) => s.events.filter((e) => e.kind === 'join').map((e) => idOf.get(e.name ?? ''))));
  let now: FilmRow[] = ledger.map((p) => {
    const first = p.chipHistory?.[0];
    const there = !joined.has(p.id);
    const start = first?.base ?? units(p.buyIn || 0);
    return { id: p.id, here: there, chips: there ? start : 0, buyIn: there ? start * unit : 0, cashOut: 0, out: false };
  });

  const frames: FilmFrame[] = [];
  if (now.some((r) => r.here)) frames.push({ at: steps[0]?.at ?? Date.now(), rows: now, events: [] });
  for (const s of steps) {
    now = now.map((r) => ({ ...r }));
    const row = (name?: string) => now.find((r) => r.id === idOf.get(name ?? ''));
    for (const e of s.events) {
      const r = row(e.name);
      if (!r) continue;
      if (e.kind === 'join') Object.assign(r, { here: true, out: false, chips: units(e.amount ?? 0), buyIn: e.amount ?? 0 });
      if (e.kind === 'buyin') Object.assign(r, { here: true, out: false, chips: (r.chips ?? 0) + units(e.amount ?? 0), buyIn: (r.buyIn ?? 0) + (e.amount ?? 0) });
      if (e.kind === 'pot' && !s.trail.size) {
        const from = row(e.from);
        const u = Math.min(e.amount ?? 0, from?.chips ?? 0);
        r.chips = (r.chips ?? 0) + u;
        if (from) from.chips = (from.chips ?? 0) - u;
      }
    }
    s.trail.forEach((c, id) => {
      const r = now.find((x) => x.id === id);
      if (r && r.here && !r.out) r.chips = c.chips;
    });
    for (const e of s.events) {
      const r = row(e.name);
      if (!r) continue;
      if (e.kind === 'cashout') Object.assign(r, { out: true, chips: 0, cashOut: (r.cashOut ?? 0) + (e.amount ?? 0) });
      if (e.kind === 'bust') Object.assign(r, { out: true, chips: 0 });
    }
    frames.push({ at: s.at, rows: now, events: s.events });
  }

  const last = frames[frames.length - 1];
  if (!last) return [];

  /* Everybody has been paid out: a film that ends on an empty table says nothing. The last
     picture is what they went home with, in chips in front of them. */
  if (ledger.every((p) => p.out)) {
    let k = frames.length;
    while (k > 1 && frames[k - 1].events.length > 0 && frames[k - 1].events.every((e) => e.kind === 'cashout' || e.kind === 'count')) k--;
    const before = frames[k - 1].rows;
    const rows = before.map((r, i) => {
      const took = units(ledger[i].cashOut || 0) - units(r.cashOut ?? 0);
      return { ...r, here: true, buyIn: ledger[i].buyIn || 0, ...(took > 0 ? { chips: took, out: false } : { chips: 0, out: true, cashOut: ledger[i].cashOut || 0 }) };
    });
    return squeeze([...frames.slice(0, k), { at: last.at, rows, events: [] }], max);
  }

  // …and how it stands
  const end: FilmRow[] = ledger.map((p) => ({ id: p.id, here: true, chips: p.out ? 0 : p.chips || 0, buyIn: p.buyIn || 0, cashOut: p.cashOut || 0, out: !!p.out }));
  const same = last.rows.every((r, i) => r.here && !!r.out === !!end[i].out && Math.abs((r.chips ?? 0) - (end[i].chips ?? 0)) < 0.5);
  if (same) last.rows = end;
  else frames.push({ at: last.at, rows: end, events: [] });

  return squeeze(frames, max);
}

/** Too long for one sitting: what lies closest together becomes one picture. */
function squeeze(frames: FilmFrame[], max: number): FilmFrame[] {
  const out = [...frames];
  while (out.length > max) {
    let k = 1;
    // never the first and never the last
    for (let i = 1; i < out.length - 1; i++) if (out[i + 1].at - out[i].at < out[k + 1].at - out[k].at) k = i;
    out[k + 1] = { ...out[k + 1], events: [...out[k].events, ...out[k + 1].events] };
    out.splice(k, 1);
  }
  return out;
}

/** Is there anything to see? Four moments with somebody's chips on the move. */
export function worthPlaying(frames: FilmFrame[]): boolean {
  let moves = 0;
  for (let i = 1; i < frames.length; i++) {
    if (frames[i].rows.some((r, k) => Math.abs((r.chips ?? 0) - (frames[i - 1].rows[k].chips ?? 0)) > 0.5)) moves++;
  }
  return moves >= 4;
}
