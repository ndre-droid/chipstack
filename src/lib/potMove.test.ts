/**
 * One stack counted, one tap: where did it come from?
 * Run: node --experimental-strip-types src/lib/potMove.test.ts
 */
import { afterPot, potPartners } from './potMove.ts';

let failed = 0;
const ok = (name: string, good: boolean, more = '') => {
  if (!good) failed++;
  console.log(`${good ? '  ok ' : 'FAIL '} ${name}${good || !more ? '' : ` — ${more}`}`);
};
const table = [
  { id: 'a', chips: 3120, cashOut: 0 },
  { id: 'b', chips: 4000, cashOut: 0 },
  { id: 'c', chips: 900, cashOut: 0 },
  { id: 'd', chips: undefined, cashOut: 0 },
  { id: 'e', chips: 5000, cashOut: 0, out: true },
  { id: 'f', chips: 5000, cashOut: 20 },
];
const ids = (l: { id: string }[]) => l.map((p) => p.id).join('');
const won = { id: 'a', units: 1120, since: 0 };
ok('it came from somebody who had that much', ids(potPartners(table, won)) === 'b', ids(potPartners(table, won)));
ok('...who has that much less now', afterPot(table[1], won) === 2880);
const lost = { id: 'a', units: -350.5, since: 0 };
ok('lost chips can have gone to anybody who is playing', ids(potPartners(table, lost)) === 'bc', ids(potPartners(table, lost)));
ok('...who has that much more now', afterPot(table[2], lost) === 1250.5);
ok('nothing has moved: nothing to ask', potPartners(table, { ...won, units: 0 }).length === 0);
const all = { id: 'a', units: 900, since: 0 };
ok('all of it is possible as well', ids(potPartners(table, all)) === 'bc' && afterPot(table[2], all) === 0);

if (failed) throw new Error(`${failed} failed`);
console.log('pot move: all good');
