import {
  byColor, chipsFor, chipsForGap, codeOf, costOf, countPrompt, findPrompt, fromBase32, judge, matchPlayers, packOrder, packResult,
  parseScanLink, readFound, readOrder, scanChips, toBase32, unitsOf, unpackResult,
} from './chipScan.ts';
import { CHIP_SET_PRESETS } from './chipSetPresets.ts';
import type { Denomination } from '../types.ts';

let failed = 0;
const ok = (cond: boolean, label: string) => {
  if (cond) console.log(`  ok   ${label}`);
  else { failed++; console.error(`  FAIL ${label}`); }
};
const set = (id: string): Denomination[] =>
  CHIP_SET_PRESETS.find((p) => p.id === id)!.chips.map((c, i) => ({ id: `d${i}`, enabled: true, ...c }));

console.log('\ncolours');
{
  const nash = scanChips(set('nash'));
  ok(nash.map((c) => `${c.value}:${c.color}`).join(' ') === '1:white 5:red 10:cyan 25:green 50:orange 100:black 500:purple 1000:yellow 5000:brown', 'the Nash set reads the way a person would name it');
  for (const p of CHIP_SET_PRESETS) {
    const named = scanChips(set(p.id));
    ok(new Set(named.map((c) => c.color)).size === named.length && named.length === p.chips.length, `${p.name}: every chip has a name of its own`);
  }
  const off = set('nash'); off[1].enabled = false;
  ok(!scanChips(off).some((c) => c.value === 5), 'a chip that is not in play is not offered to the model');
  ok(unitsOf([{ color: 'red', n: 4 }, { color: 'purple', n: 2 }, { color: 'pink', n: 9 }], nash) === 1020, 'worth is count times value, an unknown colour adds nothing');
}

console.log('\nwhat the model says about a strip');
const seams = (top: number, bottom: number, n: number) => Array.from({ length: n - 1 }, (_, i) => top + ((i + 1) * (bottom - top)) / n);
const strip = (n: number, extra: object = {}) => ({ nr: 1, top: 8, bottom: 88, seams: seams(8, 88, n), count: n, colors: [{ color: 'red', n }], sure: true, ...extra });
const look = (answer: unknown) => judge(answer);
const text = (parts: { color: string; n: number }[]) => parts.map((p) => p.color + p.n).join();
{
  ok(look(strip(12))!.n === 12 && look(strip(12))!.even, 'an even strip is believed');
  const missed = strip(12); missed.seams.splice(4, 1);
  ok(look(missed)!.even === false, 'one missing seam: the gap gives it away');
  const missedAndCounted = strip(12); missedAndCounted.seams.splice(4, 1); missedAndCounted.count = 11;
  ok(look(missedAndCounted)!.even === false, '…even when the total agrees with the short list');
  const extra = strip(12); extra.seams.push(20); extra.count = 13;
  ok(look(extra)!.even === false, 'an invented seam too');
  ok(look(strip(12, { sure: false }))!.even === false, 'its own doubt counts');
  ok(look(strip(1))!.n === 1 && look(strip(1))!.even, 'a single chip has no seam');
  ok(look(null) === null && look('12') === null && look({ count: 400, seams: [] }) === null, 'nonsense is no answer');
  ok(look({ seams: [1, 2, 3] })!.n === 4, 'no total: the seams are counted');
  ok(look(strip(9, { colors: [] }))!.parts.length === 0 && look(strip(9, { colors: [] }))!.n === 9, 'no colour: a number, and nothing said about colours');
  ok(look(strip(9, { colors: [{ color: 'purple', n: 2 }, { color: 'green', n: 6 }] }))!.parts.length === 0, 'colours that do not add up say nothing either');
  ok(text(look(strip(9, { colors: [{ color: 'purple', n: 2 }, { color: 'green', n: 7 }] }))!.parts) === 'purple2,green7', 'a stack of two colours is two parts');
}

console.log('\nwhere the stacks stand');
{
  const colors = scanChips(set('nash')).map((c) => c.color);
  const good = { top: [200, 300], bottom: [202, 600], width: 90, colors: ['purple', 'green'], n: 11, clear: true };
  const list = readFound({ stacks: [good, { ...good, width: 'x' }, { ...good, bottom: [1, 100] }, { ...good, colors: ['pink'] }, null, 7] }, colors);
  ok(list.length === 2 && list[1].colors.join() === colors[0], 'unusable entries are dropped, a colour outside the set is replaced');
  ok(list[0].colors.join() === 'purple,green' && list[0].guess === 11, 'the colours come from top to bottom, with a first guess at the number');
  const odd = readFound({ stacks: [{ ...good, colors: ['red', 'red', 'green', 'red'], n: 'many' }, { ...good, colors: undefined, color: 'black' }] }, colors);
  ok(odd[0].colors.join() === 'red,green,red' && odd[0].guess === null && odd[1].colors.join() === 'black', 'the same colour twice in a row is one; an old-style answer still reads');
  ok(readFound(null, colors).length === 0 && readFound({ stacks: 'no' }, colors).length === 0, 'no list, no stacks');
  ok(findPrompt(colors).includes('white, red, cyan') && countPrompt([7.4, 8.1], colors).includes('strip 2: 8.1'), 'the prompts carry the set and the chip height');
}

console.log('\na gap in the sum');
{
  const nash = scanChips(set('nash'));
  ok(chipsForGap(25, nash)?.chip.color === 'green' && chipsForGap(-10, nash)?.chip.color === 'cyan', 'a gap of one chip names the chip');
  ok(chipsForGap(15, nash)?.n === 3 && chipsForGap(15, nash)?.chip.color === 'red', 'three of them still');
  ok(chipsForGap(0, nash) === null && chipsForGap(37, nash) === null, 'no gap, or none a single colour explains');
  const rest = chipsFor(1240, nash)!;
  ok(unitsOf(rest, nash) === 1240 && rest.reduce((n, p) => n + p.n, 0) === 6, 'what is left on the table, in as few chips as possible');
  ok(chipsFor(0, nash)?.length === 0, 'nothing left is nothing');
  ok(chipsFor(12, nash.filter((c) => c.value >= 5)) === null, 'an amount these chips cannot make is not made up');
}

console.log('\nwhat it cost');
{
  ok(Math.abs(costOf('claude-opus-5-6', { input_tokens: 1_000_000, output_tokens: 0 }) - 4) < 1e-9, 'a million tokens in');
  ok(Math.abs(costOf('claude-opus-5-6', { input_tokens: 2000, output_tokens: 1500 }) - 0.038) < 1e-9, 'one look: 0.8 cents in, 3 cents out');
  ok(costOf('claude-sonnet-5-6', { input_tokens: 2000, output_tokens: 1500 }) * 2 === costOf('claude-opus-5-6', { input_tokens: 2000, output_tokens: 1500 }), 'Sonnet is half of it');
  ok(costOf('claude-haiku-5-5', null) === 0 && costOf('claude-haiku-5-5', { input_tokens: 'x' }) === 0, 'no numbers, no bill');
}

console.log('\nthere and back');
{
  for (const s of ['', 'a', 'Zoë 🦊', 'Jürgen,"x"', 'x'.repeat(200)]) ok(fromBase32(toBase32(s)) === s, `base32 keeps ${JSON.stringify(s.slice(0, 12))}`);
  ok(fromBase32('a!b') === null, 'and refuses anything else');
  const chips = scanChips(set('nash')).map((c) => ({ color: c.color, value: c.value }));
  const order = { names: ['Nahuel', 'Flo', 'Zoë 🦊', 'Maximiliana-Sophie'], chips, unit: 0.01, total: 6000 };
  const hash = packOrder(order);
  ok(/^#[a-z][A-Za-z0-9-]*$/.test(hash) && hash.length < 110, `the order is a plain, short #name (${hash.length})`);
  const back = readOrder(hash)!;
  ok(back.names.join() === 'Nahuel,Flo,Zoë 🦊,Maximiliana-So' && back.unit === 0.01 && back.total === 6000 && JSON.stringify(back.chips) === JSON.stringify(chips), 'and it still knows who is playing with what');
  const odd = readOrder(packOrder({ ...order, chips: [{ color: 'pink', value: 2.5 }], names: [], total: null }))!;
  ok(odd.chips[0].value === 2.5 && odd.total === null && odd.names.length === 0, 'half a point survives, and nothing known stays unknown');
  ok(readOrder('') === null && readOrder('#tv') === null && readOrder('#scan-1-r5r5-0-0-P-A') === null && readOrder('#scan-0-r5-0-0-P-A') === null && readOrder('#scan-100-nash-0-0-') === null, 'other names are not an order');
  const later = readOrder(packOrder({ ...order, before: [2000, 0, 1500.5, 2500] }))!;
  ok(later.before?.join() === '2000,0,1500.5,2500' && later.names.length === 4, 'the last known stacks travel along');
  const usual = packOrder({ ...order, names: ['Nahuel', 'Flo', 'Laura', 'Meret', 'Iliane'], before: [2000, 4000, 1500, 2500, 6000] });
  ok(usual === '#scan-100-nash-6000-2000x4000x1500x2500x6000-P-Nahuel-Flo-Laura-Meret-Iliane' && readOrder(usual)!.names.join() === 'Nahuel,Flo,Laura,Meret,Iliane', `plain names stay plain (${usual.length})`);
  const many = packOrder({ ...order, names: Array.from({ length: 10 }, (_, i) => `Mitspieler${i}`), before: Array(10).fill(12345) });
  ok(readOrder(many)!.before === undefined && readOrder(many)!.names.length === 10, 'a long table travels without them');
  ok(back.before === undefined && readOrder(packOrder({ ...order, before: [1, 2] }))!.before === undefined, '…if there are any, and one for every name');
  const res = [{ name: 'Nahuel', stacks: [{ color: 'red' as const, n: 14 }, { color: 'black' as const, n: 3 }] }, { name: 'Flo', stacks: [] }];
  const packed = packResult(res);
  ok(JSON.stringify(unpackResult(packed)) === JSON.stringify(res), 'a result survives the trip');
  ok(JSON.stringify(parseScanLink(`https://x.github.io/chipstack/?scan=${packed}`)) === JSON.stringify(res), 'out of the web link');
  ok(JSON.stringify(parseScanLink(`chipstack://scan/${packed}`)) === JSON.stringify(res), 'out of the app link');
  const full = Array.from({ length: 10 }, (_, i) => ({ name: `Spieler ${i + 1}`, stacks: chips.map((c) => ({ color: c.color, n: 20 })) }));
  ok(packResult(full).length < 700, `ten players with nine stacks each still fit in a link (${packResult(full).length})`);
  ok(codeOf(byColor([{ color: 'red', n: 3 }, { color: 'black', n: 2 }, { color: 'red', n: 9 }, { color: 'green', n: 0 }])) === 'r12k2', 'two stacks of one colour travel as one number');
  ok(parseScanLink('https://x/chipstack/?tv=1234') === null && parseScanLink('chipstack://scan/zzzz') === null, 'other links are left alone');
  ok(unpackResult(`a${toBase32('A|r-4')}`) === null && unpackResult(`a${toBase32('A|x7')}`) === null && unpackResult(`a${toBase32('A')}`) === null, 'a broken result is refused, not guessed at');
  ok(unpackResult(`b${packed.slice(1)}`) === null, 'a newer format too');
}

console.log('\nwho is who');
{
  const seats = [{ id: 'a', name: 'Nahuel' }, { id: 'b', name: 'Flo' }, { id: 'c', name: 'Laura' }];
  const r = (...names: string[]) => names.map((name) => ({ name, stacks: [] }));
  ok(matchPlayers(r('Maximiliana-So'), [seats[0], { id: 'm', name: 'Maximiliana-Sophie' }]).join() === 'm', 'a name cut short on the way still finds its owner');
  ok(matchPlayers(r('laura ', 'Nahuel'), seats).join() === 'c,a', 'by name first');
  ok(matchPlayers(r('Nahuel', 'Spieler 2', 'Laura'), seats).join() === 'a,b,c', 'an unknown name takes the seat it was asked for');
  ok(matchPlayers(r('X', 'Y', 'Z', 'W'), seats)[3] === null, 'more photos than players: one is left over');
}

if (failed) { console.error(`chipScan: ${failed} failed`); process.exit(1); }
console.log('\nchipScan: all checks passed');
