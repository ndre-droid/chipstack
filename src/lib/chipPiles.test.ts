import assert from 'node:assert/strict';
import { chipsFor, chipsSince, MAX_DRAWN, MAX_SEEN_PILE, pileSpots, pilesOf, type ChipCount } from './chipPiles.ts';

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
/* What has been counted is what lies there: a photo of 12 tens, 10 twenty-fives, 5 fifties
   and 5 five-hundreds is drawn as exactly that, in the same four stacks. */
const SEEN: ChipCount[] = [{ value: 10, n: 12 }, { value: 25, n: 10 }, { value: 50, n: 5 }, { value: 500, n: 5 }];
const TEN = NASH.filter((v) => v >= 10);
assert.deepEqual(chipsSince(SEEN, 3120, START, TEN), SEEN);
assert.deepEqual(pilesOf(chipsSince(SEEN, 3120, START, TEN)!), SEEN);
// a buy-in on top: the chips that are handed out for it
assert.deepEqual(chipsSince(SEEN, 4120, START, TEN, 9), [{ value: 10, n: 22 }, { value: 25, n: 20 }, { value: 50, n: 10 }, { value: 100, n: 4 }, { value: 500, n: 5 }]);
// ...and where that is more than there is room for, a few small ones are traded up, no more
assert.deepEqual(chipsSince(SEEN, 4120, START, TEN), [{ value: 10, n: 12 }, { value: 25, n: 20 }, { value: 50, n: 12 }, { value: 100, n: 4 }, { value: 500, n: 5 }]);
// a pot lost: paid in big chips, the small ones stay where they are
assert.deepEqual(chipsSince(SEEN, 3120 - 1050, START, TEN), [{ value: 10, n: 12 }, { value: 25, n: 10 }, { value: 50, n: 4 }, { value: 500, n: 3 }]);
// no small ones to pay with: a 500 is changed
assert.deepEqual(chipsSince([{ value: 500, n: 3 }], 1430, START, TEN), [{ value: 10, n: 3 }, { value: 100, n: 4 }, { value: 500, n: 2 }]);
// it always comes to the amount, and never to more chips than there is room for
for (let u = 10; u <= 20_000; u += 10) {
  const c = chipsSince(SEEN, u, START, TEN);
  if (!c) continue;
  assert.equal(sum(c), u, `${u} since the photo, drawn as ${sum(c)}`);
  const p = pilesOf(c, MAX_SEEN_PILE);
  assert.ok(p.length <= Math.max(6, c.length) && p.every((x) => x.n > 0 && x.n <= MAX_SEEN_PILE), `${u}: ${p.map((x) => x.n)}`);
  assert.equal(sum(p), u);
}
assert.ok(chipsSince(SEEN, 20, START, TEN), 'almost nothing left of it');
// a chip that is not in play here any more, or nothing to go by: then it is a guess again
assert.equal(chipsSince([{ value: 5, n: 4 }], 20, START, TEN), null);
assert.equal(chipsSince([], 500, START, TEN), null);
assert.equal(chipsSince(SEEN, 0, START, TEN), null);

// two piles never stand in one another
for (let k = 2; k <= 6; k++) {
  const s = pileSpots(k);
  for (let i = 0; i < k; i++) for (let j = i + 1; j < k; j++) assert.ok(Math.hypot(s[i].x - s[j].x, s[i].z - s[j].z) >= 1.99, `${k} piles: ${i} and ${j} touch`);
}
console.log('chipPiles ok');
