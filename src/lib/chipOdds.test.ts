import { isDone, isSure, LIVE_PRIOR, suspect, trustAfter, weighTable, type Seen } from './chipOdds.ts';
import { scanChips, type Look, type Part, type ScanColor } from './chipScan.ts';
import { CHIP_SET_PRESETS } from './chipSetPresets.ts';

let failed = 0;
const ok = (cond: boolean, label: string) => {
  if (cond) console.log(`  ok   ${label}`);
  else { failed++; console.error(`  FAIL ${label}`); }
};
const nash = scanChips(CHIP_SET_PRESETS.find((p) => p.id === 'nash')!.chips.map((c, i) => ({ id: `d${i}`, enabled: true, ...c })));
/** what the phone makes of a stack: [number, probability] */
const seen = (colors: ScanColor | ScanColor[], counts: [number, number][], more: Partial<Seen> = {}): Seen => {
  const list = Array.isArray(colors) ? colors : [colors];
  return {
    colors: list, guess: null, clear: true, steep: false, hidden: false, looks: [],
    counts: counts.map(([n, p]) => ({ n, p, runs: list.length > 1 ? [2, n - 2] : [n] })), ...more,
  };
};
const look = (n: number, color: ScanColor = 'red', even = true): Look => ({ n, even, parts: [{ color, n }] });
const text = (parts: Part[]) => parts.map((p) => p.color + p.n).join('+');
const took = (v: ReturnType<typeof weighTable>) => v.stacks.map((s) => text(s.parts)).join(' ');
const money = (units: number, trust = 0.9) => ({ units, trust });
const steady: [number, number][] = [[12, 0.98], [11, 0.01], [13, 0.01]];

console.log('\none stack on its own');
{
  const v = weighTable([seen('red', steady)], nash, null);
  ok(took(v) === 'red12' && !v.fits && !v.total, 'the likeliest number is taken');
  ok(!isSure(v.stacks[0], v), 'but the phone alone is not enough before it has ever been proved right');
  const proved = weighTable([seen('red', steady)], nash, null, trustAfter(60, 1));
  ok(proved.stacks[0].p > v.stacks[0].p && isSure(proved.stacks[0], proved), 'after sixty stacks it is');
  const poor = weighTable([seen('red', steady)], nash, null, trustAfter(30, 30));
  ok(poor.stacks[0].p < v.stacks[0].p - 0.2, 'and after thirty wrong ones it is hardly worth asking');
  const twice = weighTable([seen('red', steady, { looks: [look(12)] })], nash, null);
  ok(twice.stacks[0].p > 0.97 && isSure(twice.stacks[0], twice), 'phone and Claude saying the same is a count');
  const torn = weighTable([seen('red', [[12, 0.6], [13, 0.4]], { looks: [look(13)] })], nash, null);
  ok(took(torn) === 'red13', 'where the phone wavers, Claude decides');
  const against = weighTable([seen('red', steady, { looks: [look(13)] })], nash, null);
  ok(!isSure(against.stacks[0], against), 'where it does not, the two of them are a question');
  const thrice = weighTable([seen('red', steady, { looks: [look(13), look(13)] })], nash, null);
  ok(took(thrice) === 'red13' && thrice.stacks[0].p > 0.85, 'until Claude has said it twice');
  ok(weighTable([seen('red', steady, { clear: false })], nash, null).stacks[0].p < v.stacks[0].p, 'half hidden counts for less');
  ok(weighTable([seen('red', steady, { steep: true })], nash, null).stacks[0].p < v.stacks[0].p, 'and so does a photo from high up');
  const blind = weighTable([seen('red', [], { guess: 7 })], nash, null);
  ok(took(blind) === 'red7' && blind.stacks[0].p < 0.5, 'nothing measured: the first guess, and no trust in it');
}

console.log('\nthe money on the table');
{
  // 12 red (60), 9 green (225), 3 black (300): 585
  const table = [seen('red', steady), seen('green', [[9, 0.97], [8, 0.02]]), seen('black', [[3, 0.99], [4, 0.01]])];
  const v = weighTable(table, nash, money(585));
  ok(v.fits && took(v) === 'red12 green9 black3' && isDone(v), 'it adds up: nobody has to look again');
  ok(v.stacks.every((s) => s.p > 0.98) && v.all > 0.95, 'and that is a far better proof than the phone gives itself');
  const off = weighTable([seen('red', [[12, 0.6], [13, 0.39]]), table[1], table[2]], nash, money(590));
  ok(off.fits && took(off) === 'red13 green9 black3', 'a number that was nearly as likely, and fits, is the one');
  ok(isSure(off.stacks[0], off), '…and that settles it');
  const hidden = weighTable(table, nash, money(610));
  ok(took(hidden) === 'red12 green9 black3' ? !hidden.fits : !isDone(hidden), 'a green chip missing: no stack is quietly made one higher');
  const far = weighTable(table, nash, money(1085));
  ok(!far.fits && took(far) === 'red12 green9 black3', 'a purple chip is missing altogether: the counts stay as they are');
  ok(!isDone(far), 'and somebody should have a look');
  const forced = weighTable([seen('red', steady), seen('red', [[8, 0.98], [9, 0.01]])], nash, money(105));
  ok(!isDone(forced), 'one chip too many somewhere, and two stacks it could be: a question');
}

console.log('\nwhen the phone turns out to be lost');
{
  const four: ScanColor[] = ['red', 'green', 'black', 'purple'];
  const sum = 3 * 12 * (5 + 25 + 100 + 500);
  const many = Array.from({ length: 12 }, (_, i) => seen(four[i % 4], steady));
  const fine = weighTable(many, nash, money(sum));
  ok(fine.faith > 0.75 && isDone(fine), 'twelve stacks, one sum: the phone can do this');
  const checked = many.map((s, i) => (i < 4 ? { ...s, looks: [look(i % 2 ? 11 : 13, four[i])] } : s));
  const lost = weighTable(checked, nash, money(sum));
  ok(lost.faith < fine.faith - 0.2, 'four closer looks, four times wrong: perhaps it cannot');
  ok(lost.stacks.slice(4).every((s) => !isSure(s, lost)), '…and then every other stack has to be looked at too, even if the sum is right');
}

console.log('\ncolours');
{
  const mixed = seen(['purple', 'green'], [[9, 0.95], [10, 0.04]]);
  const v = weighTable([mixed], nash, money(2 * 500 + 7 * 25));
  ok(took(v) === 'purple2+green7' && v.fits, 'two colours are two numbers');
  const border = weighTable([{ ...mixed, looks: [{ n: 9, even: true, parts: [{ color: 'purple', n: 3 }, { color: 'green', n: 6 }] }] }], nash, money(3 * 500 + 6 * 25));
  ok(took(border) === 'purple3+green6' && border.fits, 'the money decides where the border is, too');
  const lamp = weighTable([seen('black', steady, { looks: [look(12, 'orange'), look(12, 'orange')] })], nash, null);
  ok(!isSure(lamp.stacks[0], lamp) || took(lamp) === 'orange12', 'a colour seen differently from close up is never waved through');
  const unseen = weighTable([seen('green', steady, { hidden: true })], nash, null);
  ok(unseen.stacks[0].p < 0.6, 'a second colour nobody has named is a doubt');
  const calmed = weighTable([seen('green', steady, { hidden: true, looks: [look(12, 'green')] })], nash, null);
  ok(isSure(calmed.stacks[0], calmed), '…until somebody has looked and says there is none');
  const silent = weighTable([seen('green', steady, { looks: [{ n: 12, even: true, parts: [] }] })], nash, null);
  ok(took(silent) === 'green12' && isSure(silent.stacks[0], silent), 'a look that says nothing about colours does not speak against them');
}

console.log('\nwhat a person has said');
{
  const fixed: Seen = { ...seen('red', []), fixed: [{ color: 'red', n: 11 }] };
  const v = weighTable([fixed, seen('green', [[9, 0.9], [10, 0.1]])], nash, money(55 + 250));
  ok(took(v) === 'red11 green10' && v.fits, 'is not up for discussion, and helps to settle the rest');
  ok(weighTable([], nash, money(100)).stacks.length === 0, 'an empty table is no table');
  ok(!isDone(weighTable([seen('red', [])], nash, money(5))), 'and a stack nobody could count is not done');
}

console.log('\nthe phone on its own, live');
{
  const live = (color: ScanColor, n: number, p: number, tint = 1, or: ScanColor = 'orange') =>
    seen(color, [[n, p], [n + 1, (1 - p) * 0.7], [n - 1, (1 - p) * 0.3]], { tints: [{ colors: [color], p: tint }, { colors: [or], p: 1 - tint }] });
  const alone = (s: Seen[], units?: number) => weighTable(s, nash, units === undefined ? null : money(units), LIVE_PRIOR);
  const good = alone([live('red', 12, 0.99, 0.995), live('black', 7, 0.99, 0.995)]);
  ok(good.stacks.every((s) => isSure(s, good, true)), 'many clear looks are enough to write a stack down');
  const dim = alone([live('red', 12, 0.99, 0.9)]);
  ok(!isSure(dim.stacks[0], dim, true), 'a colour that could be another one is not');
  const pot = alone([live('red', 12, 0.99, 0.995), live('green', 9, 0.99, 0.995)], 60 + 225 + 850);
  ok(!pot.fits && pot.stacks.every((s) => isSure(s, pot, true) && !isSure(s, pot)), 'money that is still in the pot does not make every stack doubtful');
  const one = alone([live('red', 12, 0.99, 0.995), live('green', 9, 0.985, 0.995)], 60 + 225 + 25);
  ok(took(one) === 'red12 green10' && !isSure(one.stacks[1], one, true), 'a chip the money puts there, against the phone, has to be looked at');
  const list = [live('red', 12, 0.9999), live('green', 9, 0.99), live('green', 14, 0.9999)];
  const parts: Part[][] = [[{ color: 'red', n: 12 }], [{ color: 'green', n: 9 }], [{ color: 'green', n: 14 }]];
  ok(suspect(list, parts, nash, 25) === 1, 'one green chip is missing: the green stack that was less clear is the one to look at');
  ok(suspect(list, parts, nash, 500) === null, 'a missing purple chip is nobody\'s fault here');
  ok(suspect([live('red', 12, 0.9999, 0.98)], [[{ color: 'red', n: 12 }]], nash, 12 * 45) === 0, 'red that could have been orange explains a gap as well');
}

if (failed) { console.error(`chipOdds: ${failed} failed`); process.exit(1); }
console.log('\nchipOdds: all checks passed');
