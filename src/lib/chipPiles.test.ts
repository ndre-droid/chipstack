import assert from 'node:assert/strict';
import { chipsFor, MAX_DRAWN, pileSpots, pilesOf, type ChipCount } from './chipPiles.ts';

const NASH = [1, 5, 10, 25, 50, 100, 500, 1000, 5000];
const START: ChipCount[] = [
  { value: 10, n: 10 },
  { value: 25, n: 10 },
  { value: 50, n: 5 },
  { value: 100, n: 4 },
];
const sum = (c: ChipCount[]) => c.reduce((s, x) => s + x.value * x.n, 0);
const count = (c: ChipCount[]) => c.reduce((s, x) => s + x.n, 0);

// somebody who has just sat down has the chips the Plan tab hands out, not a likeness
assert.deepEqual(chipsFor(1000, START, NASH.filter((v) => v >= 10)), START);

// what lies there is what it is worth, for every stack a night can produce
for (let u = 10; u <= 12_000; u += 10) {
  const c = chipsFor(u, START, NASH.filter((v) => v >= 10));
  assert.equal(sum(c), u, `${u} drawn as ${sum(c)}`);
  assert.ok(count(c) <= MAX_DRAWN, `${u}: ${count(c)} chips`);
}

// with coins of 1 and 5 on the table too
for (const u of [1, 4, 7, 23, 415, 416, 999, 2130]) assert.equal(sum(chipsFor(u, [], NASH)), u);

// what no chip can make is left out, never rounded up (415 is 25 and tens, 417 is not)
assert.equal(sum(chipsFor(417, START, [10, 25, 50, 100])), 415);
assert.deepEqual(chipsFor(4, START, [10, 25]), []);
assert.deepEqual(chipsFor(0, START, NASH), []);
assert.deepEqual(chipsFor(500, [], []), []);

// 30 out of 25s and 10s is three 10s: the biggest first would get stuck at 25
assert.deepEqual(chipsFor(30, [], [10, 25]), [{ value: 10, n: 3 }]);

// a big tournament stack does not hang and does not explode
const big = chipsFor(3_200_000, [{ value: 25, n: 8 }, { value: 100, n: 8 }, { value: 500, n: 4 }], NASH.filter((v) => v >= 25));
assert.equal(sum(big), 3_200_000);

// piles: nothing is lost, none is taller than it may be, never more than there is room for
for (let u = 10; u <= 9000; u += 70) {
  const c = chipsFor(u, START, NASH.filter((v) => v >= 10));
  const p = pilesOf(c);
  assert.equal(p.reduce((s, x) => s + x.n * x.value, 0), u);
  assert.ok(p.length <= 6, `${u}: ${p.length} piles`);
  assert.equal(pileSpots(p.length).length, p.length);
}
// two piles never stand in one another
for (let k = 2; k <= 6; k++) {
  const s = pileSpots(k);
  for (let i = 0; i < k; i++) for (let j = i + 1; j < k; j++) assert.ok(Math.hypot(s[i].x - s[j].x, s[i].z - s[j].z) >= 1.99, `${k} piles: ${i} and ${j} touch`);
}
console.log('chipPiles ok');
