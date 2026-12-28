/**
 * What is certain about tonight's colours is remembered, and nothing else.
 * Run: node --experimental-strip-types src/lib/chipLight.test.ts
 */
import type { Known } from './chipNames.ts';

const store = new Map<string, string>();
(globalThis as unknown as { localStorage: Partial<Storage> }).localStorage = {
  getItem: (k) => store.get(k) ?? null,
  setItem: (k, v) => { store.set(k, v); },
  removeItem: (k) => { store.delete(k); },
};
const { forgetLight, learn, remember, remembered } = await import('./chipLight.ts');

let failed = 0;
const ok = (name: string, good: boolean, more = '') => {
  if (!good) failed++;
  console.log(`${good ? '  ok ' : 'FAIL '} ${name}${good || !more ? '' : ` — ${more}`}`);
};
/** tonight's lamp is warm */
const ORANGE = [150, 52, 26];
const RED = [116, 24, 23];
const BLACK = [21, 19, 20];

{
  let m = learn([], [{ color: 'red', paint: ORANGE }]);
  m = learn(m, [{ color: 'orange', paint: [152, 53, 26] }]);
  ok('what was learned wrong is forgotten when somebody knows better', m.length === 1 && m[0].color === 'orange', JSON.stringify(m));
  m = learn(m, [{ color: 'red', paint: RED }]);
  ok('another colour does not push it out', m.length === 2);
  for (let i = 0; i < 20; i++) m = learn(m, [{ color: 'orange', paint: [150, 52 + i, 26] }, { color: 'black', paint: BLACK }]);
  ok('a few of each are enough', m.filter((k) => k.color === 'orange').length === 6 && m.filter((k) => k.color === 'black').length === 1, `${m.length}`);
  ok('... and the newest ones', m.some((k) => k.color === 'orange' && k.paint[1] === 71));
}
{
  const known: Known[] = [{ color: 'red', paint: RED }];
  ok('nothing is known at the start of an evening', remembered().length === 0);
  remember([]);
  ok('nothing said, nothing written', store.size === 0);
  remember(known);
  ok('what somebody has said is kept', remembered().length === 1 && [...store.values()].join().includes('red'));
  forgetLight();
  ok('another room, another lamp', remembered().length === 0 && store.size === 0);
}

if (failed) throw new Error(`${failed} failed`);
console.log('chip light: all good');
