/**
 * The parts of the phone's eye that can be tested without a picture: which stacks belong
 * together, how often the colour changes, and what lies around them. (The whole chain, with
 * the network and a real picture, runs in e2e/photo-count.spec.ts.)
 * Run: node --experimental-strip-types src/lib/phoneEye.test.ts
 */
import { colourRuns, group } from './phoneEye.ts';
import { FINDER_COLORS, ground, readSights, strayChips, unhalf, withTop, type Sight, type Sights } from './stackFinder.ts';

let failed = 0;
const ok = (name: string, good: boolean, more = '') => {
  if (!good) failed++;
  console.log(`${good ? '  ok ' : 'FAIL '} ${name}${good || !more ? '' : ` — ${more}`}`);
};
const stack = (x: number, foot: number, chips = 8, width = 40, p = 0.9): Sight => ({ top: [x, foot - chips * width * 0.082], bottom: [x, foot], width, guess: chips, p });
const at = (list: Sight[]) => list.map((s) => s.bottom[0]).sort((a, b) => a - b).join(' ');

{
  const mine = [stack(200, 300), stack(250, 305, 3), stack(300, 298, 14)];
  ok('stacks side by side belong together', at(group(mine, 512, 512)) === '200 250 300');
  ok('the neighbour\'s, a hand further on, do not', at(group([...mine, stack(470, 250, 6)], 512, 512)) === '200 250 300');
  ok('...unless the phone is pointed at them', at(group([stack(40, 300), stack(90, 300), stack(256, 260, 6)], 512, 512)) === '256');
  ok('what stands far behind looks smaller and is somebody else\'s', at(group([...mine, stack(255, 210, 8, 18)], 512, 512)) === '200 250 300');
  ok('a second row is still the same player', at(group([...mine, stack(225, 268, 5, 36)], 512, 512)) === '200 225 250 300');
  ok('nothing is nothing', group([], 512, 512).length === 0);
}
{
  // red, red, red, green, green: with one chip in the middle that looks a little like orange
  const [red, green, orange] = ['red', 'green', 'orange'].map((c) => FINDER_COLORS.indexOf(c as (typeof FINDER_COLORS)[number]));
  const chip = (of: number, p = 0.9) => Float64Array.from(FINDER_COLORS, (_, i) => Math.log(i === of ? p : (1 - p) / 11 + 0.02));
  const runs = colourRuns([chip(red), chip(orange, 0.4), chip(red), chip(green), chip(green)], [red, green, orange]);
  ok('a colour changes once, and one odd chip is not a change', JSON.stringify(runs) === JSON.stringify([{ color: red, n: 3 }, { color: green, n: 2 }]), JSON.stringify(runs));
  ok('a colour that is not in this set is never seen', colourRuns([chip(orange), chip(orange)], [red, green]).every((r) => r.color !== orange));
  ok('one chip of another colour on top is seen', colourRuns([chip(green, 0.97), chip(red, 0.97), chip(red, 0.97)], [red, green]).length === 2);
}
{
  // a map with one stack in it: background everywhere, and chips where they are drawn
  const W = 40;
  const H = 40;
  const map = new Float32Array(W * H * 32);
  const put = (x0: number, x1: number, y0: number, y1: number, kind: number) => {
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { map[(y * W + x) * 32 + 13] = 0; map[(y * W + x) * 32 + 13 + kind] = 8; }
  };
  for (let i = 0; i < W * H; i++) { map[i * 32] = map[i * 32 + 1] = map[i * 32 + 2] = -9; map[i * 32 + 13] = 8; }
  const sights: Sights = { map, w: W, h: H };
  ok('an empty table has no stacks', readSights(sights).length === 0);
  const one = [stack(80, 100, 8, 40)];
  put(15, 25, 18, 25, 2);
  ok('the chips of a stack are its own', strayChips(sights, one).length === 0, JSON.stringify(strayChips(sights, one)));
  const low = stack(80, 100, 6, 40); // the network has begun two chips too far down
  ok('a chip edge right above a stack belongs to it', Math.abs(withTop(sights, low).top[1] - one[0].top[1]) < 1 && withTop(sights, low).guess === 8, JSON.stringify(withTop(sights, low)));
  ok('...and where there is none it stays', withTop(sights, stack(80, 100, 8.6, 40)).guess === 8.6);
  put(28, 33, 14, 24, 5);
  const more = strayChips(sights, one);
  ok('chips beside it are not', more.length === 1 && more[0].area > 0.3 && more[0].cells.length === 50 && more[0].cells.every(([x]) => x >= 112), JSON.stringify(more));
}
{
  // three stacks in a row, one behind them, and the pot
  const row = [stack(100, 300, 10), stack(150, 302, 4), stack(200, 298, 7)];
  const held = (list: Sight[], angle: number) => { const g = ground(list, angle); return at(list.filter((s) => g.depth(s.bottom) >= g.least)); };
  ok('a back row belongs to them', held([...row, stack(125, 284, 12, 38)], 12) === '100 125 150 200', held([...row, stack(125, 284, 12, 38)], 12));
  ok('the pot in the middle of the table does not', held([...row, stack(170, 252, 3, 28)], 12) === '100 150 200', held([...row, stack(170, 252, 3, 28)], 12));
  ok('...but seen from higher up the same distance is a back row', held([...row, stack(170, 262, 3, 36)], 28) === '100 150 170 200', held([...row, stack(170, 262, 3, 36)], 28));
  ok('one stack and a heap behind it: the one in front counts', held([stack(150, 300, 9), stack(170, 250, 3, 28)], 12) === '150');
  // the phone held crooked: the row climbs, but it is still one row
  const turn = (s: Sight): Sight => { const r = (p: [number, number]): [number, number] => [150 + (p[0] - 150) * 0.94 + (p[1] - 300) * 0.34, 300 - (p[0] - 150) * 0.34 + (p[1] - 300) * 0.94]; return { ...s, top: r(s.top), bottom: r(s.bottom) }; };
  ok('a phone held crooked does not tear the row apart', ground(row.map(turn), 12).least < Math.min(...row.map(turn).map((s) => ground(row.map(turn), 12).depth(s.bottom))));
}
{
  const out = new Float32Array(5);
  unhalf(Uint16Array.from([0x3c00, 0xc000, 0x3555, 0x0001, 0]), out);
  ok('half-precision numbers', out[0] === 1 && out[1] === -2 && Math.abs(out[2] - 1 / 3) < 1e-3 && out[3] === 2 ** -24 && out[4] === 0, [...out].join(' '));
}

if (failed) throw new Error(`${failed} failed`);
console.log('phone eye: all good');
