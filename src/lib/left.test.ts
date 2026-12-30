/* Who is still playing: `node --experimental-strip-types src/lib/left.test.ts` */
import { hasLeft } from './left.ts';

let failed = 0;
const ok = (name: string, is: boolean) => {
  console.log(`  ${is ? 'ok  ' : 'FAIL'} ${name}`);
  if (!is) failed++;
};
ok('sits there from the start', !hasLeft({ cashOut: 0 }));
ok('has cashed out', hasLeft({ cashOut: 12, out: true }));
ok('has lost everything and gone', hasLeft({ cashOut: 0, out: true }));
ok('cashed out, came back and plays', !hasLeft({ cashOut: 12, out: false }));
ok('an old ledger that knows only the money', hasLeft({ cashOut: 12 }));
if (failed) process.exit(1);
console.log('left: all checks passed');
