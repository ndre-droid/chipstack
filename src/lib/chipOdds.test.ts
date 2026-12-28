import { isClear, isDone, isSure, readPicture, suspect, trustAfter, weighTable, type Seen, type Ways } from './chipOdds.ts';
import { scanChips, tally, type Part, type ScanColor } from './chipScan.ts';
import { CHIP_SET_PRESETS } from './chipSetPresets.ts';

let failed = 0;
const ok = (cond: boolean, label: string) => {
  if (cond) console.log(`  ok   ${label}`);
  else { failed++; console.error(`  FAIL ${label}`); }
};
const nash = scanChips(CHIP_SET_PRESETS.find((p) => p.id === 'nash')!.chips.map((c, i) => ({ id: `d${i}`, enabled: true, ...c })));
const NAME: Record<string, ScanColor> = { W: 'white', R: 'red', C: 'cyan', G: 'green', O: 'orange', K: 'black', P: 'purple', Y: 'yellow', B: 'brown' };
/** what a stack could be: "RRRG" (chip by chip from the top), how likely that number is, and those colours */
const way = (line: string, count: number, colours = 1): Ways['list'][number] => {
  const chips = [...line].map((c) => NAME[c]);
  return { parts: tally(chips, nash), n: chips.length, count, colours, line: chips };
};
const ways = (list: Ways['list'], more: Partial<Ways> = {}): Ways => ({ list, clear: true, steep: false, ...more });
/** a stack of one colour, with the chances of every number */
const plain = (c: string, counts: [number, number][], more: Partial<Ways> = {}) => ways(counts.map(([n, p]) => way(c.repeat(n), p)), more);
const text = (parts: Part[]) => parts.map((p) => p.color + p.n).join('+');
const took = (v: ReturnType<typeof weighTable>) => v.stacks.map((s) => text(s.parts)).join(' ');
const money = (units: number, trust = 0.9) => ({ units, trust });
const steady: [number, number][] = [[12, 0.98], [11, 0.01], [13, 0.01]];

console.log('\none stack on its own');
{
  const v = weighTable([plain('R', steady)], nash, null);
  ok(took(v) === 'red12' && !v.fits && !v.total, 'the likeliest number is taken');
  ok(isSure(v.stacks[0], v), 'and many clear looks are enough');
  const poor = weighTable([plain('R', steady)], nash, null, trustAfter(30, 30));
  ok(poor.stacks[0].p < v.stacks[0].p - 0.2 && !isSure(poor.stacks[0], poor), 'after thirty wrong ones they are not');
  const torn = weighTable([plain('R', [[12, 0.6], [13, 0.4]])], nash, null);
  ok(took(torn) === 'red12' && !isSure(torn.stacks[0], torn), 'twelve or thirteen: a question');
  ok(weighTable([plain('R', steady, { clear: false })], nash, null).stacks[0].p < v.stacks[0].p, 'half hidden counts for less');
  ok(weighTable([plain('R', steady, { steep: true })], nash, null).stacks[0].p < v.stacks[0].p, 'and so does a picture from high up');
  const mixed = weighTable([ways([way('RORRKO', 0.98, 0.7), way('RORRPO', 0.98, 0.28)])], nash, null);
  ok(took(mixed) === 'red3+orange2+black1' && !isSure(mixed.stacks[0], mixed), 'one chip black or purple: a question as well');
  ok(isClear(0.93) && isClear(0.8, 0.06) && !isClear(0.8, 0.14) && !isClear(0.7, 0.01), 'a doubt that is spread thin is not worth a question, one that has a name is');
}

console.log('\nthe money on the table');
{
  // 12 red (60), 9 green (225), 3 black (300): 585
  const table = [plain('R', steady), plain('G', [[9, 0.97], [8, 0.02]]), plain('K', [[3, 0.99], [4, 0.01]])];
  const v = weighTable(table, nash, money(585));
  ok(v.fits && took(v) === 'red12 green9 black3' && isDone(v), 'it adds up: nobody has to look again');
  ok(v.stacks.every((s) => s.p > 0.98) && v.all > 0.95, 'and that is a far better proof than the phone gives itself');
  const off = weighTable([plain('R', [[12, 0.6], [13, 0.39]]), table[1], table[2]], nash, money(590));
  ok(off.fits && took(off) === 'red13 green9 black3', 'a number that was nearly as likely, and fits, is the one');
  ok(isSure(off.stacks[0], off), '... and that settles it');
  const hidden = weighTable(table, nash, money(610));
  ok(took(hidden) === 'red12 green9 black3' ? !hidden.fits : !isDone(hidden), 'a green chip missing: no stack is quietly made one higher');
  const far = weighTable(table, nash, money(1085));
  ok(!far.fits && took(far) === 'red12 green9 black3', 'a purple chip is missing altogether: the counts stay as they are');
  ok(far.stacks.every((s) => isSure(s, far)), 'and money that is still in the pot does not make them doubtful');
  const forced = weighTable([plain('R', steady), plain('R', [[8, 0.98], [9, 0.01]])], nash, money(105));
  ok(!isDone(forced), 'one chip too many somewhere, and two stacks it could be: a question');
  const one = weighTable([plain('R', steady), plain('G', [[9, 0.985], [10, 0.01]])], nash, money(60 + 250));
  ok(!one.stacks.every((s) => isSure(s, one)), 'a chip the money puts there, against the phone, has to be looked at');
}

console.log('\ncolours');
{
  // the stack from the photo, and the same one read with a green chip that could be turquoise
  const stack = ways([way('KKOOGOGOGOKOOOO', 0.97, 0.62), way('KKOOCOCOCOKOOOO', 0.97, 0.37)]);
  const v = weighTable([stack], nash, money(825));
  ok(took(v) === 'green3+orange9+black3' && v.fits && isSure(v.stacks[0], v), 'the money tells green from turquoise');
  const other = weighTable([stack], nash, money(780));
  ok(took(other) === 'cyan3+orange9+black3' && other.fits, '... either way');
  const border = weighTable([ways([way('PPGGGGGGG', 0.95, 0.9), way('PPPGGGGGG', 0.95, 0.08)])], nash, money(3 * 500 + 6 * 25));
  ok(took(border) === 'green6+purple3' && border.fits, 'and how many there are of each');
}

console.log('\nwhat a person has said');
{
  const v = weighTable([{ ...plain('R', []), fixed: [{ color: 'red', n: 11 }] }, plain('G', [[9, 0.9], [10, 0.1]])], nash, money(55 + 250));
  ok(took(v) === 'red11 green10' && v.fits, 'is not up for discussion, and helps to settle the rest');
  ok(weighTable([], nash, money(100)).stacks.length === 0, 'an empty table is no table');
  ok(!isDone(weighTable([plain('R', [])], nash, money(5))), 'and a stack nobody could count is not done');
}

console.log('\nwhere to look first');
{
  const list = [plain('R', [[12, 0.9999]]), plain('G', [[9, 0.99], [10, 0.008]]), plain('G', [[14, 0.9999]])];
  const parts: Part[][] = [[{ color: 'red', n: 12 }], [{ color: 'green', n: 9 }], [{ color: 'green', n: 14 }]];
  ok(suspect(list, parts, nash, 25) === 1, 'one green chip is missing: the green stack that was less clear is the one to look at');
  ok(suspect(list, parts, nash, 500) === null, 'a missing purple chip is nobody\'s fault here');
  ok(suspect([ways([way('RRRR', 0.99, 0.98), way('OOOO', 0.99, 0.02)])], [[{ color: 'red', n: 4 }]], nash, 4 * 45) === 0, 'red that could have been orange explains a gap as well');
}

console.log('\none picture, one light');
{
  const red = [118, 23, 22];
  const orange = [131, 46, 24];
  const seen: Seen[] = [
    { clear: true, steep: false, counts: [{ n: 3, p: 0.9, paint: [red, orange, red] }, { n: 2, p: 0.1, paint: [red, orange] }] },
    { clear: true, steep: false, counts: [{ n: 2, p: 1, paint: [orange, orange] }] },
    { clear: true, steep: false, counts: [] },
  ];
  const p = readPicture(seen, nash);
  ok(text(p.ways[0].list[0].parts) === 'red2+orange1' && text(p.ways[1].list[0].parts) === 'orange2', 'every stack gets its colours');
  ok(p.ways[0].list.some((w) => w.n === 2), '... for every number it could be');
  ok(p.ways[2].list.length === 0 && p.named.length === 3 && p.named[2].each.length === 0, 'a stack nobody could count has none');
}

if (failed) { console.error(`chipOdds: ${failed} failed`); process.exit(1); }
console.log('\nchipOdds: all checks passed');
