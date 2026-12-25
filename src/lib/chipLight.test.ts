/**
 * One stack that is certain says what the others are, under the same lamp.
 * Run: node --experimental-strip-types src/lib/chipLight.test.ts
 */
import { inThisLight, learn, type Known } from './chipLight.ts';
import type { ScanColor } from './chipScan.ts';

let failed = 0;
const ok = (name: string, good: boolean, more = '') => {
  if (!good) failed++;
  console.log(`${good ? '  ok ' : 'FAIL '} ${name}${good || !more ? '' : ` — ${more}`}`);
};
/** tonight's lamp is warm: what is orange by day is nearly brown now */
const ORANGE = [1.83, 0.88, 0.29];
const BROWN = [1.52, 0.98, 0.5];
const BLACK = [1.1, 1, 0.9];
const near = (t: number[], by = 0.03) => t.map((v, i) => v + (i % 2 ? -by : by));
const either = (p = 0.6, a: ScanColor = 'brown', b: ScanColor = 'orange') => [{ colors: [a], p }, { colors: [b], p: 1 - p }];
const known: Known[] = [{ color: 'orange', tone: ORANGE }];

{
  const out = inThisLight(either(), [near(ORANGE)], known);
  ok('it looks like the orange ones, so it is orange', out[0].colors[0] === 'orange' && out[0].p > 0.9, JSON.stringify(out));
  const not = inThisLight(either(0.5), [BROWN], known);
  ok('it does not, so it is not', not[0].colors[0] === 'brown' && not[0].p > 0.95, JSON.stringify(not));
  const both = inThisLight(either(0.5), [near(BROWN)], [...known, { color: 'brown', tone: BROWN }]);
  ok('with both of them known it is clear', both[0].colors[0] === 'brown' && both[0].p > 0.99, JSON.stringify(both));
  const other = inThisLight(either(0.9, 'purple', 'black'), [[1.12, 0.6, 1.28]], known);
  ok('a colour nobody has seen yet stays what it was', Math.abs(other[0].p - 0.9) < 1e-6);
  const [weak] = inThisLight(either(0.5), [near(ORANGE)], [{ ...known[0], p: 0.5 }]);
  ok('what is not certain itself says less', weak.colors[0] === 'orange' && weak.p > 0.8 && weak.p < 0.93, `${weak.p}`);
  const clear = inThisLight(either(0.9995, 'red', 'orange'), [near(ORANGE)], known);
  ok('it does not overrule what is plain to see', clear[0].colors[0] === 'red', JSON.stringify(clear));
}
{
  const two = [{ colors: ['brown', 'black'] as ScanColor[], p: 0.6 }, { colors: ['orange', 'black'] as ScanColor[], p: 0.4 }];
  const out = inThisLight(two, [near(ORANGE), near(BLACK)], known);
  ok('one chip on top of a stack as well', out[0].colors.join() === 'orange,black' && out[0].p > 0.9, JSON.stringify(out));
  ok('nothing known, nothing changed', inThisLight(two, [ORANGE, BLACK], []) === two && inThisLight(two, undefined, known) === two);
}
{
  let m = learn([], [{ color: 'brown', tone: ORANGE }]);
  m = learn(m, [{ color: 'orange', tone: near(ORANGE, 0.02) }]);
  ok('what was learned wrong is forgotten when the table proves it', m.length === 1 && m[0].color === 'orange', JSON.stringify(m));
  for (let i = 0; i < 20; i++) m = learn(m, [{ color: 'orange', tone: near(ORANGE, i / 100) }, { color: 'black', tone: BLACK }]);
  ok('a few of each are enough', m.filter((k) => k.color === 'orange').length === 4 && m.filter((k) => k.color === 'black').length === 1, `${m.length}`);
  ok('...and the newest ones', m.some((k) => Math.abs(k.tone[0] - ORANGE[0] - 0.19) < 1e-9));
}

if (failed) throw new Error(`${failed} failed`);
console.log('chip light: all good');
