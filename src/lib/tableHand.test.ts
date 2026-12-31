import assert from 'node:assert/strict';
import { BANK } from './chipFlows.ts';
import { pileSpots } from './chipPiles.ts';
import { CASE_D, CASE_GAP, chipsRound, layTable, RAIL_W, type Laid } from './tableFit.ts';
import { fromRound, HandPost, HandWatch, OWED_MS, toRound, type Spot, type TableHand } from './tableHand.ts';
import { layWall } from './tableWall.ts';

const places = (l: Laid) => new Map<string, Spot>(chipsRound(l.fit, l.seats, l.seats.map(() => pileSpots(4))).map((p, i) => [`p${i}`, { x: p.x, z: p.z }]));
const box = (l: Laid): Spot => ({ x: -l.fit.a * 0.35, z: l.fit.b + RAIL_W + CASE_GAP + CASE_D / 2 });

for (let n = 1; n <= 10; n++) {
  const phone = layTable(412, 612, n);
  const wall = layWall(1440, 920, n, { w: 500, h: 250 });
  const [a, b] = [places(phone), places(wall)];
  const over = (p: Spot) => fromRound(wall.fit, b, box(wall), toRound(phone.fit, a, box(phone), p));
  const off = (p: Spot, q: Spot) => Math.hypot(p.x - q.x, p.z - q.z);

  // in front of somebody on the phone is in front of them on the wall, and so is the case
  for (const [id, p] of a) assert.ok(off(over(p), b.get(id)!) < 0.6, `${n} players: ${id} is missed by ${off(over(p), b.get(id)!).toFixed(2)}`);
  assert.ok(off(over(box(phone)), box(wall)) < 0.6, `${n} players: the case is missed`);

  // on the way there it gets nearer all the time, without a jump
  const [first, last] = [a.get('p0')!, a.get(`p${n - 1}`)!];
  for (const [from, to, goal] of [[box(phone), last, b.get(`p${n - 1}`)!], [last, first, b.get('p0')!]] as const) {
    let before = over(from);
    let far = off(before, goal);
    const all = Math.max(4, far);
    for (let k = 1; k <= 40; k++) {
      const at = over({ x: from.x + ((to.x - from.x) * k) / 40, z: from.z + ((to.z - from.z) * k) / 40 });
      assert.ok(off(at, before) < all * 0.2, `${n} players: it jumps ${off(at, before).toFixed(1)} of ${all.toFixed(1)}`);
      assert.ok(off(at, goal) < far + all * 0.12, `${n} players: it goes the wrong way`);
      far = off(at, goal);
      before = at;
    }
    assert.ok(far < 0.6);
  }
}

/* The post: one at a time, never the same twice, always the newest. */
const hand = (x: number, is: TableHand['is'] = 'up'): TableHand => ({ g: 1, is, from: BANK, over: null, chips: [100], x, y: 0, amount: 10 });
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
{
  const sent: TableHand[] = [];
  let under = 0;
  let most = 0;
  const post = new HandPost(async (h) => {
    most = Math.max(most, ++under);
    await wait(30);
    under--;
    sent.push(h);
  }, 20, 10_000);
  for (let i = 0; i <= 60; i++) {
    post.put(hand(i));
    await wait(5);
  }
  post.put(hand(99, 'done'));
  await wait(120);
  assert.equal(most, 1, 'two at once');
  assert.ok(sent.length > 4 && sent.length < 16, `${sent.length} messages for 60 moves`);
  assert.equal(sent.at(-1)!.is, 'done', 'the end has to arrive');
  post.stop();
  sent.forEach((h, i) => i && assert.ok(h.x > sent[i - 1].x, 'an old one after a newer one'));
}
{
  // no connection: nothing piles up, nothing is thrown, and afterwards it goes on
  let tries = 0;
  const post = new HandPost(async () => {
    tries++;
    throw new Error('offline');
  }, 5, 10_000);
  post.put(hand(1));
  post.put(hand(2));
  await wait(40);
  assert.equal(tries, 2);
  post.stop();
}
{
  // a finger that keeps still is still there; one that has let go is not
  const sent: string[] = [];
  const post = new HandPost(async (h) => sent.push(h.is), 1, 25);
  post.put(hand(1));
  await wait(90);
  assert.ok(sent.length >= 3, 'it has gone quiet');
  post.put(hand(1, 'back'));
  await wait(20);
  const n = sent.length;
  await wait(80);
  assert.equal(sent.length, n, 'it goes on talking');
}

/* The wall's side: the hand and the ledger, in whatever order they arrive. */
const msg = (g: number, is: TableHand['is'], over: string | null, from = BANK) => ({ g, is, over, from });
{
  // the usual way: carried, let go, and the ledger says so
  const w = new HandWatch();
  assert.equal(w.hear(msg(1, 'up', null), false, 0), 'new');
  assert.equal(w.hear(msg(1, 'up', 'ann'), false, 200), 'same');
  assert.equal(w.hear(msg(1, 'done', 'ben'), false, 400), 'same');
  assert.equal(w.ledger([{ from: BANK, to: 'ben' }], 600), true);
  assert.equal(w.now, null);
  assert.equal(w.hear(msg(1, 'done', 'ben'), false, 700), null, 'the same message once more');
}
{
  // the ledger is faster than the hand: those chips have travelled, and nothing hangs there for ever
  const w = new HandWatch();
  w.hear(msg(1, 'up', 'ann'), false, 0);
  assert.equal(w.ledger([{ from: BANK, to: 'ben' }], 100), false);
  assert.equal(w.hear(msg(1, 'done', 'ben'), false, 250), 'end');
  assert.equal(w.now, null);
}
{
  // two buy-ins in a row: the first result does not take the second one out of the hand
  const w = new HandWatch();
  w.hear(msg(1, 'up', null), false, 0);
  w.hear(msg(1, 'done', 'ann'), false, 300);
  assert.equal(w.hear(msg(2, 'up', null), false, 500), 'new');
  assert.equal(w.ledger([{ from: BANK, to: 'ann' }], 700), false);
  assert.equal(w.now?.g, 2);
  w.hear(msg(2, 'up', 'ben'), false, 800);
  assert.equal(w.ledger([{ from: BANK, to: 'ben' }], 1200), true);
}
{
  // ...nor if the end of the first one never arrived, before or after its result
  const w = new HandWatch();
  w.hear(msg(1, 'up', null), false, 0);
  w.hear(msg(2, 'up', null), false, 300);
  assert.equal(w.ledger([{ from: BANK, to: 'ann' }], 400), false);
  assert.equal(w.ledger([{ from: BANK, to: 'ben' }], 900), true, 'and the second is its own');
  const v = new HandWatch();
  v.hear(msg(1, 'up', 'cem'), false, 0);
  assert.equal(v.ledger([{ from: BANK, to: 'ann' }], 100), false);
  v.hear(msg(2, 'up', null), false, 300);
  assert.equal(v.ledger([{ from: BANK, to: 'ben' }], 900), true);
}
{
  // somebody else's chips do not touch the hand, and a pot is between two
  const w = new HandWatch();
  w.hear(msg(1, 'ask', 'ann', 'ben'), false, 0);
  assert.equal(w.ledger([{ from: BANK, to: 'cem' }], 100), false);
  assert.equal(w.now?.from, 'ben');
  assert.equal(w.ledger([{ from: 'ben', to: 'ann' }], 200), true);
  // put back
  w.hear(msg(2, 'up', null, 'ann'), false, 1000);
  assert.equal(w.hear(msg(2, 'back', null, 'ann'), false, 1200), 'end');
  assert.equal(w.now, null);
  // what lay there before the wall was switched on
  assert.equal(new HandWatch().hear(msg(9, 'up', 'ann'), true, 0), null);
}
{
  // nobody waits for a result for ever
  const w = new HandWatch();
  w.hear(msg(1, 'done', 'ann'), false, 0);
  w.hear(msg(2, 'up', 'ann'), false, 100);
  assert.equal(w.ledger([{ from: BANK, to: 'ann' }], OWED_MS + 200), true);
}

console.log('tableHand: ok');
