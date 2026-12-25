/**
 * What is left open after a count, and what one answer settles.
 * Run: node --experimental-strip-types src/lib/scanSession.test.ts
 */
import type { LiveStack } from './liveCount.ts';
import type { ScanChip, ScanColor } from './chipScan.ts';
import { answerColour, clearShots, colourQuestion, openRound, openStacks, shotOf, takeCount } from './scanSession.ts';

let failed = 0;
const ok = (name: string, good: boolean, more = '') => {
  if (!good) failed++;
  console.log(`${good ? '  ok ' : 'FAIL '} ${name}${good || !more ? '' : ` — ${more}`}`);
};
const chips: ScanChip[] = [{ color: 'red', value: 5, hex: '#d00' }, { color: 'orange', value: 50, hex: '#f80' }, { color: 'black', value: 100, hex: '#111' }];
const RED = [1.95, 0.6, 0.45];
const pile = (n: number, ways: [ScanColor[], number][], tones: number[][], runs = [n]): LiveStack => ({
  found: { top: [500, 400], bottom: [500, 600], width: 100, colors: ways[0][0], guess: n, clear: true },
  rungs: [], parts: ways[0][0].map((color, i) => ({ color, n: runs[i] })), p: ways[0][1], hue: ways[0][1], sure: ways[0][1] > 0.9, looks: 8,
  seen: { colors: ways[0][0], tints: ways.map(([colors, p]) => ({ colors, p })), tones, guess: null, clear: true, steep: false, hidden: false, counts: [{ n, p: 0.999, runs }, { n: n + 1, p: 0.001, runs: runs.map((r, i) => r + (i ? 0 : 1)) }], looks: [] },
});
const how = { ask: null, eye: async () => { throw new Error('not here'); }, parallel: 1 };
const open = () => openRound({ ids: ['a', 'b', 'c'], chips, total: null, before: [0, 0, 0], how });

open();
takeCount('a', [pile(14, [[['black'], 0.999], [['red'], 0.001]], [[1, 1, 1]]), pile(8, [[['orange'], 0.52], [['red'], 0.47]], [RED])]);
const q = colourQuestion('a');
ok('red or orange: that is the question', q?.stack === 1 && q.colors.join() === 'orange,red' && openStacks(shotOf('a')) === 1, JSON.stringify(q));
answerColour('a', q!, 'red');
await new Promise((done) => setTimeout(done, 300));
ok('one tap, and nothing is open any more', openStacks(shotOf('a')) === 0 && colourQuestion('a') === null && shotOf('a')!.rows[1].color === 'red', JSON.stringify(shotOf('a')!.rows));
takeCount('b', [pile(5, [[['orange'], 0.55], [['red'], 0.45]], [RED.map((v) => v + 0.02)])]);
ok('the next stack that looks like it is not asked about again', openStacks(shotOf('b')) === 0 && shotOf('b')!.rows[0].color === 'red', JSON.stringify(shotOf('b')!.rows));
takeCount('c', [pile(9, [[['orange', 'black'], 0.6], [['black', 'black'], 0.4]], [[1.6, 0.85, 0.3], [1, 1, 1]], [1, 8])]);
ok('a single chip on top is not black if the black ones look different', colourQuestion('c') === null && shotOf('c')!.rows[0].color === 'orange' && openStacks(shotOf('c')) === 0, JSON.stringify(shotOf('c')!.rows));
clearShots();
ok('nothing counted, nothing to ask', colourQuestion('a') === null);

if (failed) throw new Error(`${failed} failed`);
console.log('scan session: all good');
