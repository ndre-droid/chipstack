import { chipsFor, chipsForGap, rungsOf, sameChips, scanChips, tally, unitsOf } from './chipScan.ts';
import { CHIP_SET_PRESETS } from './chipSetPresets.ts';
import type { Denomination } from '../types.ts';

let failed = 0;
const ok = (cond: boolean, label: string) => {
  if (cond) console.log(`  ok   ${label}`);
  else { failed++; console.error(`  FAIL ${label}`); }
};
const set = (id: string): Denomination[] =>
  CHIP_SET_PRESETS.find((p) => p.id === id)!.chips.map((c, i) => ({ id: `d${i}`, enabled: true, ...c }));
const nash = scanChips(set('nash'));

console.log('\ncolours');
{
  ok(nash.map((c) => `${c.value}:${c.color}`).join(' ') === '1:white 5:red 10:cyan 25:green 50:orange 100:black 500:purple 1000:yellow 5000:brown', 'the Nash set reads the way a person would name it');
  for (const p of CHIP_SET_PRESETS) {
    const named = scanChips(set(p.id));
    ok(new Set(named.map((c) => c.color)).size === named.length && named.length === p.chips.length, `${p.name}: every chip has a name of its own`);
  }
  const off = set('nash'); off[1].enabled = false;
  ok(!scanChips(off).some((c) => c.value === 5), 'a chip that is not in play is not looked for');
}

console.log('\nwhat a stack is worth');
{
  ok(unitsOf([{ color: 'red', n: 4 }, { color: 'purple', n: 2 }, { color: 'pink', n: 9 }], nash) === 1020, 'count times value, an unknown colour adds nothing');
  // the stack the app took for 26.80 €: two of the green chips were yellow ones to it
  const line = [...'KKOOGOGOGOKOOOO'].map((c) => ({ K: 'black', O: 'orange', G: 'green' } as const)[c]!);
  const parts = tally(line, nash);
  ok(parts.map((p) => p.color + p.n).join('+') === 'green3+orange9+black3', 'chip by chip becomes one entry per colour, in the order of the set');
  ok(unitsOf(parts, nash) === 825, 'and that is 8.25 €');
  ok(tally([], nash).length === 0, 'no chips, no entry');
  ok(sameChips([{ color: 'red', n: 2 }, { color: 'green', n: 1 }], [{ color: 'green', n: 1 }, { color: 'red', n: 1 }, { color: 'red', n: 1 }]), 'the same chips in another order are the same chips');
  ok(!sameChips([{ color: 'red', n: 2 }], [{ color: 'red', n: 3 }]), 'one more is not');
}

console.log('\na gap in the sum');
{
  ok(chipsForGap(25, nash)?.chip.color === 'green' && chipsForGap(-10, nash)?.chip.color === 'cyan', 'a gap of one chip names the chip');
  ok(chipsForGap(15, nash)?.n === 3 && chipsForGap(15, nash)?.chip.color === 'red', 'three of them still');
  ok(chipsForGap(0, nash) === null && chipsForGap(37, nash) === null, 'no gap, or none a single colour explains');
  const rest = chipsFor(1240, nash)!;
  ok(unitsOf(rest, nash) === 1240 && rest.reduce((n, p) => n + p.n, 0) === 6, 'what is left on the table, in as few chips as possible');
  ok(chipsFor(0, nash)?.length === 0, 'nothing left is nothing');
  ok(chipsFor(12, nash.filter((c) => c.value >= 5)) === null, 'an amount these chips cannot make is not made up');
}

console.log('\nthe lines that are drawn on a stack');
{
  const measured = [[0, 0.3, 0.7, 1], [0, 0.45, 1]];
  ok(rungsOf(measured, 2).join() === '0,0.45,1', 'they belong to the number that is shown, not to the one this look liked best');
  ok(rungsOf(measured, 4).join() === '0,0.25,0.5,0.75,1', 'a number nobody measured: evenly spread');
  ok(rungsOf(measured, 0).length === 4 && rungsOf([], 0).length === 0, 'no number yet: the likeliest one, if there is any');
}

if (failed) { console.error(`chipScan: ${failed} failed`); process.exit(1); }
console.log('\nchipScan: all checks passed');
