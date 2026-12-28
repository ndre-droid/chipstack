/**
 * Which chips are these? On the real ones, in the light they were photographed in and in others.
 * Run: node --experimental-strip-types src/lib/chipNames.test.ts
 */
import { readLight, swatchesOf, type Known } from './chipNames.ts';
import { scanChips, type ScanColor } from './chipScan.ts';
import { CHIP_SET_PRESETS } from './chipSetPresets.ts';

let failed = 0;
const ok = (name: string, good: boolean, more = '') => {
  if (!good) failed++;
  console.log(`${good ? '  ok ' : 'FAIL '} ${name}${good || !more ? '' : ` — ${more}`}`);
};

/**
 * Three photos of the real chips on a desk in the evening (28.12.2026): every chip from top to
 * bottom, and what lib/seamEye measured on its edge. Counted by hand. The app of that day read
 * the first stack as 26.80 €, with two yellow chips worth 10 € each; it was 8.25 €.
 */
const PHOTOS: [string, string][][] = [
  [
    ['KKOOGOGOGOKOOOO', '21 21 25, 22 21 24, 149 52 29, 145 53 30, 45 71 44, 164 58 31, 47 78 45, 159 58 27, 48 77 44, 166 59 27, 28 24 26, 165 60 29, 176 64 30, 186 69 34, 138 48 26'],
  ], [
    ['RORRKORORROKR', '106 19 19, 119 38 21, 107 19 19, 112 22 22, 19 16 18, 142 49 23, 123 24 22, 134 45 19, 111 21 21, 116 24 22, 130 41 20, 20 14 13, 128 25 22'],
    ['ROOGOROGKGRRRO', '121 25 22, 133 47 24, 141 48 26, 37 52 28, 122 42 22, 112 22 22, 127 45 23, 33 50 25, 17 14 15, 38 53 26, 114 21 21, 112 22 22, 111 22 21, 95 32 16'],
  ], [
    ['KKK', '23 22 23, 21 19 20, 28 25 23'],
    ['RRRRROOO', '131 23 26, 134 29 27, 132 28 27, 131 26 24, 142 24 24, 141 48 23, 123 42 21, 123 44 24'],
    ['GGG', '39 66 34, 34 52 27, 28 44 24'],
    ['RROOOOOORRRRR', '120 25 27, 117 24 26, 130 44 26, 128 43 24, 129 44 23, 130 48 26, 133 48 27, 135 49 28, 120 25 26, 116 24 25, 117 27 24, 116 25 23, 109 24 23'],
  ],
];
const stacks = PHOTOS.map((p) => p.map(([line, paint]) => ({ line, paint: paint.split(', ').map((q) => q.split(' ').map(Number)) })));
const SHORT: Partial<Record<ScanColor, string>> = { white: 'W', red: 'R', cyan: 'C', green: 'G', orange: 'O', black: 'K', purple: 'P', yellow: 'Y', brown: 'B' };
const short = (colors: ScanColor[]) => colors.map((c) => SHORT[c]).join('');

/** the set, and how likely each colour is to be on the table */
const nash = (odds: Partial<Record<ScanColor, number>> = {}) =>
  swatchesOf(scanChips(CHIP_SET_PRESETS.find((p) => p.id === 'nash')!.chips.map((c, i) => ({ id: `d${i}`, enabled: true, ...c }))).map((c) => ({ ...c, odds: odds[c.color] ?? 1 })));
/** a stack at 10 € is made of these; the rest would be a surprise */
const tonight = nash({ purple: 0.3, yellow: 0.05, brown: 0.002 });

/** another lamp, and another exposure, on the same chips */
const lit = (paint: number[], [r, g, b]: number[]) =>
  paint.map((v, c) => Math.min(255, 255 * Math.min(1, ((v / 255) ** 2.2) * [r, g, b][c]) ** (1 / 2.2)));
const LAMPS: [string, number[]][] = [
  ['as photographed', [1, 1, 1]],
  ['warm', [1.25, 0.9, 0.5]],
  ['candles', [1.5, 0.75, 0.25]],
  ['daylight', [0.8, 1, 1.5]],
  ['a cold blue one', [0.55, 0.95, 2.2]],
  ['half as bright', [0.5, 0.5, 0.5]],
  ['twice as bright', [2, 2, 2]],
  ['three times as bright', [3, 3, 3]],
];

{
  let chips = 0;
  for (const [name, lamp] of LAMPS) {
    let right = 0;
    let all = 0;
    let least = 1;
    for (const photo of stacks) {
      const seen = photo.map((s) => ({ paint: s.paint.map((p) => lit(p, lamp)) }));
      const light = readLight(seen, tonight);
      photo.forEach((s, i) => {
        const said = light.name(seen[i]);
        const line = short(said.lines[0].colors);
        all += s.line.length;
        right += [...s.line].filter((c, k) => c === line[k]).length;
        least = Math.min(least, said.lines[0].p);
      });
    }
    chips = all;
    ok(`${name}: all ${all} chips`, right === all, `${right} right`);
    if (name === 'as photographed') ok('... and no stack is much of a doubt', least > 0.8, `${least}`);
  }
  ok('that is every chip on the three photos', chips === 69);
}
{
  const seen = stacks[1];
  const said = readLight(seen, nash()).name(seen[0]);
  ok('no colour more likely than another: still right', short(said.lines[0].colors) === stacks[1][0].line, short(said.lines[0].colors));
  ok('every chip says how sure it is, and what it could be instead', said.each.length === 13 && said.each.every((p) => p > 0.8 && p <= 1) && said.instead.length === 13);
  const sum = said.lines.reduce((s, l) => s + l.p, 0);
  ok('the ways to read it add up to one at most', sum <= 1 + 1e-9 && sum > 0.8, `${sum}`);
}
{
  // the difference between two colours says more than each of them alone
  const red = [118, 23, 22];
  const orange = [131, 46, 24];
  const alone = readLight([{ paint: [red, red, red] }], nash({ red: 0.05, purple: 0.3, yellow: 0.05, brown: 0.002 }));
  const beside = readLight([{ paint: [red, red, red, orange, orange, orange] }], nash({ red: 0.05, purple: 0.3, yellow: 0.05, brown: 0.002 }));
  const p = (l: typeof alone, paint: number[][]) => l.name({ paint }).each[0];
  ok('a red chip is red beside an orange one, even if nobody expected it', short(beside.name({ paint: [red, red, red, orange, orange, orange] }).lines[0].colors) === 'RRROOO');
  ok('... and more surely so than on its own', p(beside, [red, red, red]) > p(alone, [red, red, red]), `${p(beside, [red, red, red])} ${p(alone, [red, red, red])}`);
}
{
  // white chips in a yellow light, and nothing else to compare them with
  const white = [214, 170, 92];
  const shadow = [172, 136, 74];
  const known: Known[] = [{ color: 'white', paint: [208, 166, 90] }];
  const pair = { paint: [white, shadow] };
  const guess = readLight([pair], nash()).name(pair).each[0];
  const told = readLight([pair], nash(), known).name(pair);
  ok('once somebody has said what they are, that holds', short(told.lines[0].colors) === 'WW' && told.each[0] > 0.9 && told.each[0] > guess, `${short(told.lines[0].colors)} ${told.each[0]} (${guess})`);
  const other = readLight([{ paint: [[118, 23, 22], [40, 66, 35]] }], tonight, [{ color: 'red', paint: [118, 23, 22] }]).name({ paint: [[40, 66, 35]] });
  ok('... for the chips that look like it, not for the others', short(other.lines[0].colors) === 'G');
}
{
  // six chips in a yellow light and nothing beside them; the network has seen the whole table
  const set = nash();
  const paint = Array.from({ length: 6 }, () => [214, 176, 104]);
  const says = (color: ScanColor) => paint.map(() => set.map((s) => Math.log(s.color === color ? 0.7 : 0.04)));
  const p = (stack: Parameters<ReturnType<typeof readLight>['name']>[0]) => { const said = readLight([stack], set).name(stack); return short(said.lines[0].colors)[0] + said.each[0].toFixed(2); };
  const [alone, white, yellow] = [p({ paint }), p({ paint, votes: says('white') }), p({ paint, votes: says('yellow') })];
  ok('where the colour leaves it open, the network is heard', white[0] === 'W' && yellow[0] === 'Y' && Number(yellow.slice(1)) > 0.85, `${alone} ${white} ${yellow}`);
  const wrong = { ...stacks[0][0], votes: stacks[0][0].paint.map(() => set.map((s) => Math.log(s.color === 'yellow' ? 0.8 : 0.03))) };
  ok('... but it cannot talk an orange chip into a yellow one', short(readLight([wrong], tonight).name(wrong).lines[0].colors) === 'KKOOGOGOGOKOOOO');
}
{
  const light = readLight(stacks[0], tonight);
  ok('a blur of orange and green chips could be chips', light.could([104, 65, 37]) && light.could([95, 38, 27]));
  ok('a tube of blue plastic could not', !light.could([33, 47, 111]) && !light.could([24, 30, 71]));
}
{
  ok('no chips, no trouble', readLight([], tonight).name({ paint: [] }).lines.length <= 1 && readLight([{ paint: [[1, 1, 1]] }], []).name({ paint: [[1, 1, 1]] }).lines.length === 0);
  const t = performance.now();
  const seen = Array.from({ length: 6 }, () => stacks[1][0]);
  for (let i = 0; i < 5; i++) readLight(seen, tonight);
  const ms = (performance.now() - t) / 5;
  ok('quick enough for a live picture', ms < 120, `${ms.toFixed(0)} ms`);
}

if (failed) throw new Error(`${failed} failed`);
console.log('chip names: all good');
