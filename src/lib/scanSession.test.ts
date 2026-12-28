/**
 * What becomes of a count: what goes into the table by itself, what is asked, and what one
 * answer settles for the rest of the evening.
 * Run: node --experimental-strip-types src/lib/scanSession.test.ts
 */
import { swatchesOf } from './chipNames.ts';
import { scanChips, unitsOf, type FoundStack, type ScanColor } from './chipScan.ts';
import { CHIP_SET_PRESETS } from './chipSetPresets.ts';
import type { Seen } from './chipOdds.ts';

const store = new Map<string, string>();
(globalThis as unknown as { localStorage: Partial<Storage> }).localStorage = {
  getItem: (k) => store.get(k) ?? null,
  setItem: (k, v) => { store.set(k, v); },
  removeItem: (k) => { store.delete(k); },
};
const { forgetLight } = await import('./chipLight.ts');
const {
  addRow, answerColour, answerNumber, checkShot, clearShots, coloursOf, dropShots, editRow, hasNumbers, holdRound, keepScore, openRound, openStacks, phoneScore, questionOf,
  shotOf, takeCount, takeRest,
} = await import('./scanSession.ts');

let failed = 0;
const ok = (name: string, good: boolean, more = '') => {
  if (!good) failed++;
  console.log(`${good ? '  ok ' : 'FAIL '} ${name}${good || !more ? '' : ` — ${more}`}`);
};
const chips = scanChips(CHIP_SET_PRESETS.find((p) => p.id === 'nash')!.chips.map((c, i) => ({ id: `d${i}`, enabled: true, ...c })));
const paint = Object.fromEntries(swatchesOf(chips).map(({ color, ref }) =>
  [color, ref.map((v, i) => Math.min(255, 255 * (v * [2, 1, 0.58][i] * 0.065) ** (1 / 2.2)))])) as Record<ScanColor, number[]>;
const NAME: Record<string, ScanColor> = { W: 'white', R: 'red', C: 'cyan', G: 'green', O: 'orange', K: 'black', P: 'purple', Y: 'yellow', B: 'brown' };
const found: FoundStack = { top: [500, 400], bottom: [500, 600], width: 100, clear: true };
/** a stack as the camera saw it: chip by chip, what its edges look like, and how likely the number is */
const pile = (line: string, { p = 0.99, more = 1, as }: { p?: number; more?: 1 | -1; as?: number[] } = {}): { found: FoundStack; seen: Seen } => {
  const paints = [...line].map((c) => as ?? paint[NAME[c]]);
  const other = more > 0 ? [...paints, paints[paints.length - 1]] : paints.slice(0, -1);
  return { found, seen: { clear: true, steep: false, counts: [{ n: paints.length, p, paint: paints }, { n: other.length, p: 1 - p, paint: other }] } };
};
const open = (total: number | null = null, ids = ['a', 'b', 'c']) => openRound({ ids, chips, total, before: ids.map(() => 0) });
const worth = (id: string) => { const s = shotOf(id); return hasNumbers(s) ? unitsOf(s.rows, chips) : null; };
const fresh = () => { clearShots(); forgetLight(); store.clear(); };

{
  open();
  takeCount('a', [pile('KKOOGOGOGOKOOOO')]);
  const s = shotOf('a')!;
  ok('the stack from the photo is 8.25 €, and nobody is asked', worth('a') === 825 && openStacks(s) === 0 && questionOf('a') === null, JSON.stringify(s.rows));
  ok('one row for every colour in it', s.rows.map((r) => `${r.stack}:${r.color}${r.n}`).join(' ') === '0:green3 0:orange9 0:black3');
  ok('and every chip has its colour for the picture', coloursOf('a')[0].length === 15 && coloursOf('a')[0][0].toUpperCase() === '#0C0C10');
  fresh();
}
{
  open();
  // six chips in a yellow light and nothing beside them: white ones, or yellow ones?
  const odd = [214, 176, 104];
  takeCount('a', [pile('GGGG'.replace(/G/g, 'W'), { as: odd })]);
  const q = questionOf('a');
  ok('white or yellow: that is the question', q?.about === 'colour' && q.chips.length === 4 && q.colors.includes('white') && q.colors.includes('yellow') && openStacks(shotOf('a')) === 1, JSON.stringify(q));
  if (q) answerColour(q, 'white');
  ok('one tap, and nothing is open any more', openStacks(shotOf('a')) === 0 && questionOf('a') === null && worth('a') === 4, JSON.stringify(shotOf('a')!.rows));
  takeCount('b', [pile('WWWWWWW', { as: odd.map((v) => v * 0.97) })]);
  ok('the next stack that looks like it is not asked about again', openStacks(shotOf('b')) === 0 && worth('b') === 7, JSON.stringify(shotOf('b')!.rows));
  takeCount('a', [pile('RRRR')]);
  ok('counted once more, the answer belongs to the old picture', questionOf('a') === null && worth('a') === 20);
  fresh();
}
{
  // none of the colours that were offered: any other one can be tapped as well
  open();
  takeCount('a', [pile('WWWW', { as: [214, 176, 104] }), pile('RRR')]);
  const q = questionOf('a');
  if (q) answerColour(q, 'purple');
  ok('an answer nobody expected holds all the same', q?.about === 'colour' && !q.colors.includes('purple') && worth('a') === 4 * 500 + 15 && shotOf('a')!.rows[0].sure, JSON.stringify(shotOf('a')!.rows));
  fresh();
}
{
  open();
  takeCount('a', [pile('RRRRRROOOO', { p: 0.6 })]);
  const q = questionOf('a');
  ok('ten or eleven chips: that is a question too', q?.about === 'number' && q.numbers.join() === '10,11', JSON.stringify(q));
  if (q) answerNumber(q, 11);
  ok('... and the answer is taken', openStacks(shotOf('a')) === 0 && shotOf('a')!.rows.reduce((n, r) => n + r.n, 0) === 11, JSON.stringify(shotOf('a')!.rows));
  fresh();
}
{
  // three players, 3 × 10 €, and one stack where the phone was not sure of the number
  open(3000);
  takeCount('a', [pile('K'.repeat(10))]);
  takeCount('b', [pile('KKKKKKKK'), pile('OOOO')]);
  takeCount('c', [pile('KKKKKKKKK'), pile('OO', { p: 0.55 })]);
  ok('the sum is right to the cent: nothing is left to ask', openStacks(shotOf('c')) === 0 && worth('c') === 1000, JSON.stringify(shotOf('c')!.rows));
  keepScore('a', shotOf('a')!);
  keepScore('c', shotOf('c')!);
  const score = phoneScore();
  ok('and how good the phone was goes into its record', score?.n === 3 && score.hit === 3, JSON.stringify(score));
  // now it knows these colours
  takeCount('b', [pile('OOOO')]);
  ok('what was proved by the money is known from then on', store.get('chipstack.scan.light')?.includes('black') === true);
  fresh();
}
{
  open(1000, ['a']);
  takeCount('a', [pile('KKKKKKKKK'), pile('OO', { p: 0.97 })]);
  ok('one row can be put right by hand', worth('a') === 1000);
  editRow('a', 0, { n: 8 });
  addRow('a', 'red', 1);
  await new Promise((done) => setTimeout(done, 300));
  ok('... and a colour added to a stack', worth('a') === 905 && shotOf('a')!.rows.filter((r) => r.stack === 1).map((r) => r.color).join() === 'orange,red', JSON.stringify(shotOf('a')!.rows));
  ok('what a person has set is not open', openStacks(shotOf('a')) === 0);
  checkShot('a');
  ok('... and stays', worth('a') === 905 && !!shotOf('a')!.checked);
  fresh();
}
{
  open(2000, ['a', 'b']);
  takeCount('a', [pile('K'.repeat(12))]);
  takeRest('b', [{ color: 'black', n: 8 }]);
  ok('the last one takes what is left', worth('b') === 800 && openStacks(shotOf('b')) === 0);
  dropShots(['a', 'b']);
  ok('in the table, and forgotten here', !shotOf('a') && !shotOf('b') && questionOf('a') === null);
  holdRound(false, true);
  fresh();
}

if (failed) throw new Error(`${failed} failed`);
console.log('scan session: all good');
process.exit(0); // the round waits for more players
