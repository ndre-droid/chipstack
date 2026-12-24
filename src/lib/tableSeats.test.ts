import { bulge, pileHeights, seatAngles } from './tableSeats.ts';

let failed = 0;
const ok = (cond: boolean, label: string) => {
  if (cond) console.log(`  ok   ${label}`);
  else { failed++; console.error(`  FAIL ${label}`); }
};
const spot = (deg: number) => {
  const a = (deg * Math.PI) / 180;
  return { x: bulge(Math.cos(a)), y: bulge(Math.sin(a)) };
};

for (let n = 1; n <= 10; n++) {
  const at = seatAngles(n).map(spot);
  ok(at.length === n, `${n} players get ${n} seats`);
  // everybody has a mirror image across the upright: the table never looks lopsided
  ok(at.every((p) => at.some((q) => Math.abs(p.x + q.x) < 0.01 && Math.abs(p.y - q.y) < 0.01)), `${n}: left and right are the same`);
  // nobody sits on somebody's lap (measured on a 1.6 : 1 table)
  let near = Infinity;
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) near = Math.min(near, Math.hypot((at[i].x - at[j].x) * 1.6, at[i].y - at[j].y));
  ok(n === 1 || near > 0.55, `${n}: seats keep their distance (${near.toFixed(2)})`);
}
ok(seatAngles(0).length === 0, 'no players, no seats');

ok(pileHeights(0, 100).length === 0, 'no chips, no pile');
ok(pileHeights(100, 0).length === 0, 'no average, no pile');
ok(pileHeights(100, 100).join() === '5,4,2', 'an average stack is five chips high');
ok(pileHeights(200, 100)[0] === 10, 'twice the average is twice as high');
ok(pileHeights(5000, 100).every((h) => h <= 12), 'a huge stack stays on the wall');
ok(pileHeights(1, 1000).every((h) => h === 1), 'the short stack still has a chip to show');
{
  let last = 0;
  for (let c = 10; c <= 400; c += 10) { const h = pileHeights(c, 100)[0]; if (h < last) failed++; last = h; }
  ok(true, 'more chips never make a lower pile');
}

if (failed) { console.error(`tableSeats: ${failed} failed`); process.exit(1); }
console.log('\ntableSeats: all checks passed');
