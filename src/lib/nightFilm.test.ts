/* The evening as a film: `node --experimental-strip-types src/lib/nightFilm.test.ts` */
import type { LedgerPlayer, TimelineEvent } from '../types.ts';
import { flowsBetween } from './chipFlows.ts';
import { nightFilm, worthPlaying } from './nightFilm.ts';

let failed = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const a = JSON.stringify(got);
  const b = JSON.stringify(want);
  console.log(`  ${a === b ? 'ok  ' : 'FAIL'} ${name}${a === b ? '' : `\n       got  ${a}\n       want ${b}`}`);
  if (a !== b) failed++;
};
const T = 1_700_000_000_000;
const min = (n: number) => T + n * 60_000;
let k = 0;
const ev = (at: number, e: Omit<TimelineEvent, 'id' | 'at'>): TimelineEvent => ({ id: `e${k++}`, at, ...e });
const chips = (f: { rows: { chips?: number }[] }) => f.rows.map((r) => r.chips);

// three sit down, one pot, one rebuy, one count, one leaves
const story: TimelineEvent[] = [
  ev(min(0), { kind: 'join', name: 'Ann', amount: 10 }),
  ev(min(0) + 4, { kind: 'join', name: 'Ben', amount: 10 }),
  ev(min(5), { kind: 'join', name: 'Cem', amount: 10 }),
  ev(min(30) + 3, { kind: 'pot', name: 'Ann', from: 'Ben', amount: 1000 }),
  ev(min(31), { kind: 'buyin', name: 'Ben', amount: 10 }),
  ev(min(40), { kind: 'level', amount: 2 }),
  ev(min(60) + 2, { kind: 'count', amount: 4000 }),
  ev(min(90), { kind: 'cashout', name: 'Cem', amount: 5 }),
];
const at30 = (chipsThen: number) => ({ at: min(30), chips: chipsThen, base: 1000 });
const at60 = (chipsThen: number, base: number) => ({ at: min(60), chips: chipsThen, base });
const table: LedgerPlayer[] = [
  { id: 'a', name: 'Ann', buyIn: 10, cashOut: 0, chips: 2300, chipHistory: [at30(2000), at60(2300, 1000)] },
  { id: 'b', name: 'Ben', buyIn: 20, cashOut: 0, chips: 1200, chipHistory: [at30(0), at60(1200, 2000)] },
  { id: 'c', name: 'Cem', buyIn: 10, cashOut: 5, out: true, chipHistory: [at30(1000), at60(500, 1000)] },
];
const film = nightFilm(table, story, 0.01);
console.log('an evening of three');
eq('one picture per moment, a level is not one', film.map((f) => (f.at - T) / 60_000), [0, 5, 30, 31, 60, 90]);
eq('nobody has chips before sitting down', film[0].rows.map((r) => r.here), [true, true, false]);
eq('the stacks of every moment', film.map(chips), [[1000, 1000, 0], [1000, 1000, 1000], [2000, 0, 1000], [2000, 1000, 1000], [2300, 1200, 500], [2300, 1200, 0]]);
eq('it ends as the table stands', film[film.length - 1].rows.map((r) => [r.chips, r.buyIn, r.cashOut, !!r.out]), [[2300, 10, 0, false], [1200, 20, 0, false], [0, 10, 5, true]]);
eq('worth playing', worthPlaying(film), true);

console.log('what is seen travelling');
const way = (i: number) => flowsBetween(film[i - 1].rows, film[i].rows, 0.01, true).map((f) => [f.from, f.to, f.units, f.kind]);
eq('somebody sits down', way(1), [['bank', 'c', 1000, 'buyin']]);
eq('a pot', way(2), [['b', 'a', 1000, 'pot']]);
eq('a rebuy', way(3), [['bank', 'b', 1000, 'buyin']]);
eq('an hour of poker: two have won from one', way(4), [['c', 'a', 300, 'pot'], ['c', 'b', 200, 'pot']]);
eq('goes home', way(5), [['c', 'bank', 500, 'cashout']]);

console.log('everybody has gone home');
const paid: LedgerPlayer[] = [
  { ...table[0], out: true, chips: undefined, cashOut: 23 },
  { ...table[1], out: true, chips: undefined, cashOut: 12 },
  table[2],
];
const done = nightFilm(paid, [...story, ev(min(200), { kind: 'cashout', name: 'Ann', amount: 23 }), ev(min(201), { kind: 'cashout', name: 'Ben', amount: 12 })], 0.01);
eq('ends on what they took with them, not on an empty table', done[done.length - 1].rows.map((r) => [r.chips, r.out]), [[2300, false], [1200, false], [500, false]]);
eq('and on what it means', done[done.length - 1].rows.map((r) => (r.chips ?? 0) / 100 + (r.cashOut ?? 0) - (r.buyIn ?? 0)), [13, -8, -5]);
const early = nightFilm(paid, [...story.slice(0, 7), ev(min(70), { kind: 'cashout', name: 'Cem', amount: 5 }), ev(min(80), { kind: 'pot', name: 'Ann', from: 'Ben', amount: 100 }), ev(min(200), { kind: 'cashout', name: 'Ann', amount: 23 }), ev(min(201), { kind: 'cashout', name: 'Ben', amount: 12 })], 0.01);
eq('somebody who left in the middle is gone at the end', early[early.length - 1].rows.map((r) => [r.chips, r.out]), [[2300, false], [1200, false], [0, true]]);

console.log('evenings with gaps');
eq('an empty table', nightFilm([], [], 0.01), []);
eq('nothing ever counted is not a film', worthPlaying(nightFilm([{ id: 'a', name: 'A', buyIn: 10, cashOut: 0, chips: 1000 }], [], 0.01)), false);
const renamed = nightFilm([{ ...table[0], name: 'Anna' }, table[1], table[2]], story, 0.01);
eq('somebody renamed since: there from the start, right at the end', [renamed[0].rows[0].here, renamed[renamed.length - 1].rows[0].chips], [true, 2300]);
const long = Array.from({ length: 80 }, (_, i) => ev(min(i * 3), { kind: 'buyin', name: 'Ann', amount: 1 }));
const short = nightFilm([{ id: 'a', name: 'Ann', buyIn: 80, cashOut: 0, chips: 8000 }], long, 0.01);
eq('a long one is squeezed, first and last stay', [short.length <= 26, short[0].at, chips(short[short.length - 1])], [true, min(0), [8000]]);
eq('and no event is lost on the way', short.reduce((s, f) => s + f.events.length, 0), 80);

if (failed) process.exit(1);
console.log('nightFilm: all checks passed');
