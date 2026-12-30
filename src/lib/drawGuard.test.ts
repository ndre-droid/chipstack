/* The guard against drawing oneself to death: `node --experimental-strip-types src/lib/drawGuard.test.ts` */
import { aboutToDraw, diedDrawing, drawnWell } from './drawGuard.ts';

let failed = 0;
const ok = (name: string, is: boolean) => {
  console.log(`  ${is ? 'ok  ' : 'FAIL'} ${name}`);
  if (!is) failed++;
};
const box = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
};
const T = 1_700_000_000_000;

const a = box();
ok('a new browser may draw', !diedDrawing(a, T));
aboutToDraw(a, T);
drawnWell(a);
ok('and goes on drawing when it went well', !diedDrawing(a, T + 1000));

const b = box();
aboutToDraw(b, T); // the page is gone
ok('once can be a television switched off at the wrong moment', !diedDrawing(b, T + 5000));
aboutToDraw(b, T + 5000); // and again
ok('twice is no accident', diedDrawing(b, T + 9000));
ok('the next evening it may try again', !diedDrawing(b, T + 5000 + 13 * 3_600_000));

ok('a browser without a memory is not guarded, and not stopped', !diedDrawing(null, T));
const c = box();
c.setItem('chipstack.drawGuard', '{broken');
ok('something else in its place is nothing', !diedDrawing(c, T));

if (failed) process.exit(1);
console.log('drawGuard: all checks passed');
