/**
 * Many looks, one count: when it is steady, when it is not, and that nobody is counted
 * twice. No camera here, only what lib/phoneEye would have said.
 * Run: node --experimental-strip-types src/lib/liveCount.test.ts
 */
import { swatchesOf } from './chipNames.ts';
import { scanChips, type ScanColor } from './chipScan.ts';
import { CHIP_SET_PRESETS } from './chipSetPresets.ts';
import { LiveCount } from './liveCount.ts';
import type { Taken } from './phoneEye.ts';

let failed = 0;
const ok = (name: string, good: boolean, more = '') => {
  if (!good) failed++;
  console.log(`${good ? '  ok ' : 'FAIL '} ${name}${good || !more ? '' : ` — ${more}`}`);
};

const chips = scanChips(CHIP_SET_PRESETS.find((p) => p.id === 'nash')!.chips.map((c, i) => ({ id: `d${i}`, enabled: true, ...c })));
/** what the edge of a chip looks like in the evening light of the real photos */
const paint = Object.fromEntries(swatchesOf(chips).map(({ color, ref }) =>
  [color, ref.map((v, i) => Math.min(255, 255 * (v * [2, 1, 0.58][i] * 0.065) ** (1 / 2.2)))])) as Record<ScanColor, number[]>;

/** `line`: every chip from top to bottom, if they are not all of one colour; `as`: what they look like */
type Pile = { x: number; color: ScanColor; n: number; line?: ScanColor[]; p?: number; say?: number; w?: number; as?: number[] };
/** what one look says about these stacks, seen a little off to the side */
const look = (piles: Pile[], dx = 0, dy = 0, stray = 0, what = paint.orange): Taken => ({
  angle: 12,
  others: 0,
  size: 0.2,
  stray: stray ? [{ area: stray, paint: what }] : [],
  stacks: piles.map(({ x, color, n, line, p = 0.97, say = n, w = 100, as }) => {
    const colours = (k: number) => Array.from({ length: k }, (_, i) => as ?? paint[line?.[Math.min(i, n - 1)] ?? color]);
    return {
      rungs: [Array.from({ length: say + 1 }, (_, i) => i / say)],
      found: { top: [x + dx, 600 - 20 * n + dy], bottom: [x + dx, 600 + dy], width: w, clear: true },
      seen: {
        clear: true, steep: false,
        counts: [[say, p], [say + 1, (1 - p) / 2], [say - 1, (1 - p) / 2]].filter(([k]) => k > 0).map(([k, q]) => ({ n: k, p: q, paint: colours(k) })),
      },
    };
  }),
});
const none: Taken = { stacks: [], angle: 0, others: 0, size: 0, stray: [] };
const mine: Pile[] = [{ x: 300, color: 'red', n: 8 }, { x: 420, color: 'green', n: 12 }];
const yours: Pile[] = [{ x: 280, color: 'red', n: 5 }, { x: 400, color: 'black', n: 3 }, { x: 520, color: 'orange', n: 9 }];
/** the same look again and again, every 150 ms, until it says something */
const watch = (c: LiveCount, piles: Pile[], from: number, most = 12, shift = (i: number) => i * 3) => {
  for (let i = 0; i < most; i++) {
    const l = c.feed(look(piles, shift(i), shift(i) / 2), from + i * 150);
    if (l.state !== 'counting') return { l, looks: i + 1, at: from + i * 150 };
  }
  return { l: null, looks: most, at: from + most * 150 };
};

{
  const c = new LiveCount(chips);
  ok('nothing in the picture is nothing', c.feed(none, 0).state === 'empty');
  const { l, looks } = watch(c, mine, 100);
  ok('two clear stacks are counted within a second', l?.state === 'steady' && looks >= 3 && looks <= 7, `${l?.state} after ${looks}`);
  ok('...the right number of the right colour, from left to right',
    JSON.stringify(l?.stacks.map((s) => s.parts)) === JSON.stringify([[{ color: 'red', n: 8 }], [{ color: 'green', n: 12 }]]), JSON.stringify(l?.stacks.map((s) => s.parts)));
}
{
  // the stack from the photo: nine orange chips, three green ones and three black ones between them
  const line = [...'KKOOGOGOGOKOOOO'].map((c) => ({ K: 'black', O: 'orange', G: 'green' } as const)[c]!);
  const { l } = watch(new LiveCount(chips), [{ x: 400, color: 'orange', n: 15, line }], 0);
  ok('a stack of three colours, chip by chip', l?.state === 'steady' && l.stacks[0].line.join() === line.join() && l.stacks[0].sure, l?.stacks[0].line.join());
  ok('...and as so many of each', l?.stacks[0].parts.map((p) => p.color + p.n).join() === 'green3,orange9,black3');
}
{
  // one look in the middle says something else about one of them
  const c = new LiveCount(chips);
  let l = c.feed(look(mine), 0);
  l = c.feed(look([{ ...mine[0], say: 9, p: 0.9 }, mine[1]], 4), 150);
  ok('two looks that disagree are not a count', l.state === 'counting' && l.progress < 1);
  for (let i = 2; i < 12 && l.state === 'counting'; i++) l = c.feed(look(mine, 4 * i), i * 150);
  ok('one wrong look is outvoted', l.state === 'steady' && l.stacks[0].parts[0].n === 8, JSON.stringify(l.stacks.map((s) => [s.parts, s.p])));
}
{
  // six chips in a yellow light and nothing beside them: white ones, or yellow ones?
  const open: Pile = { x: 400, color: 'white', n: 6, as: [214, 176, 104] };
  const { l, looks } = watch(new LiveCount(chips), [open], 0, 40);
  ok('nobody waits for a colour that more looks cannot settle', l?.state === 'steady' && looks > 7 && looks < 14, `${l?.state} ${looks}`);
  ok('...but it stays in doubt', !!l && !l.stacks[0].sure && l.stacks[0].hue < 0.9, `${l?.stacks[0].hue}`);
  const known = watch(new LiveCount(chips, 1, () => [{ color: 'white', paint: [210, 172, 101] }]), [open], 0, 40);
  ok('...until somebody has said what they are', known.l?.stacks[0].parts[0].color === 'white' && known.l.stacks[0].sure && known.looks < 8, `${known.looks} ${known.l?.stacks[0].hue}`);
}
{
  const c = new LiveCount(chips);
  const first = watch(c, mine, 0);
  c.take();
  let l = c.feed(look(mine, 5), first.at + 150);
  ok('what has been taken is not counted again while it stays in the picture', l.state === 'taken');
  for (let i = 0; i < 20; i++) l = c.feed(look(mine, i), first.at + 300 + i * 150);
  ok('...however long it stays', l.state === 'taken');
  // the camera swings over to the next player
  let t = first.at + 4000;
  for (let i = 0; i < 5; i++, t += 150) l = c.feed(none, t);
  ok('then there is nothing', l.state === 'empty', l.state);
  const second = watch(c, yours, t);
  ok('the next player is counted', second.l?.state === 'steady' && second.l.stacks.length === 3, second.l?.state);
}
{
  // no empty table between two players who sit close together
  const c = new LiveCount(chips);
  const first = watch(c, mine, 0);
  c.take();
  c.feed(look(mine, -70), first.at + 100); // the phone swings over
  const second = watch(c, yours, first.at + 200);
  let l = second.l;
  for (let i = 0; i < 12 && l?.state !== 'steady'; i++) l = c.feed(look(yours, i), second.at + 150 * (i + 1));
  ok('other stacks are another player, also without a gap', l?.state === 'steady' && l.stacks.length === 3, l?.state);
}
{
  // the hand comes back to the same stacks at once: that was still the same player
  const c = new LiveCount(chips);
  const first = watch(c, mine, 0);
  c.take();
  let t = first.at + 150;
  for (let i = 0; i < 6; i++, t += 150) c.feed(none, t);
  let l = c.feed(look(mine), t);
  ok('the same stacks once more are not the next player', l.state === 'again', l.state);
  for (let i = 0; i < 40; i++) l = c.feed(look(mine, i), (t += 150));
  ok('...however long they are looked at', l.state === 'again', l.state);
  l = c.feed(look([{ ...mine[0], say: 9 }, mine[1]], 40), (t += 150));
  ok('...nor when one of them is misread', l.state === 'again', l.state);
}
{
  // the same number of stacks, just as far apart, almost as high: only the chips are others
  const flo: Pile[] = [{ x: 200, color: 'red', n: 10 }, { x: 330, color: 'cyan', n: 8 }, { x: 460, color: 'orange', n: 14 }, { x: 590, color: 'purple', n: 4 }, { x: 720, color: 'yellow', n: 2 }];
  const laura: Pile[] = [{ x: 210, color: 'red', n: 8 }, { x: 335, color: 'cyan', n: 5 }, { x: 465, color: 'green', n: 6 }, { x: 590, color: 'orange', n: 5 }, { x: 715, color: 'black', n: 18 }];
  const c = new LiveCount(chips);
  const first = watch(c, flo, 0);
  c.take();
  for (let i = 1; i < 4; i++) c.feed(look(flo, -80 * i), first.at + 150 * i);
  let l = c.feed(look(laura), first.at + 600);
  let looks = 1;
  for (; looks < 20 && l.state !== 'steady'; looks++) l = c.feed(look(laura, looks), first.at + 600 + 150 * looks);
  ok('stacks that stand like the last ones are told apart by their chips', l.state === 'steady' && looks < 12, `${l.state} ${looks}`);
  ok('...and nothing of the last player is left in them', JSON.stringify(l.stacks.map((s) => s.parts[0]?.n)) === '[8,5,6,5,18]', JSON.stringify(l.stacks.map((s) => s.parts)));
}
{
  // the same chips, but the other way round: nobody turns their stacks about while they are counted
  const row: Pile[] = [{ x: 250, color: 'cyan', n: 1 }, { x: 380, color: 'orange', n: 14 }, { x: 510, color: 'black', n: 19 }];
  const back = [2, 1, 0].map((i, k) => ({ ...row[i], x: 250 + 130 * k }));
  const c = new LiveCount(chips);
  const first = watch(c, row, 0);
  c.take();
  c.feed(none, first.at + 100);
  let l = c.feed(look(back), first.at + 150);
  for (let i = 2; i < 14 && l.state !== 'steady'; i++) l = c.feed(look(back, i), first.at + 150 * i);
  ok('the same chips in another order are another player\'s', l.state === 'steady', l.state);
}
{
  // the phone has not moved, but somebody has: the last player takes chips from their stacks
  const c = new LiveCount(chips);
  const first = watch(c, mine, 0);
  c.take(true);
  const less: Pile[] = [{ ...mine[0], n: 3 }, { ...mine[1], n: 6 }];
  let l = c.feed(look(less), first.at + 150);
  for (let i = 2; i < 30; i++) l = c.feed(look(less, i % 3), first.at + 150 * i);
  ok('chips that change on the spot are not the next player\'s', l.state === 'again', l.state);
  c.swing();
  for (let i = 30; i < 44 && l.state !== 'steady'; i++) l = c.feed(look(less, i % 3), first.at + 150 * i);
  ok('...but they are once the phone has been turned', l.state === 'steady', l.state);
}
{
  // the neighbour has exactly the same stacks, half a table further on
  const c = new LiveCount(chips);
  const first = watch(c, mine, 0);
  c.take();
  let l = c.feed(look(mine, 700), first.at + 150);
  for (let i = 2; i < 6; i++) l = c.feed(look(mine, 700 + i), first.at + 150 * i);
  ok('the same chips somewhere else: somebody has to say whose they are', l.state === 'again', l.state);
  // one player, one stack, and the next one has a stack too
  const d = new LiveCount(chips);
  const one = watch(d, [mine[0]], 0);
  d.take();
  d.feed(look([mine[0]], -90), one.at + 100);
  l = d.feed(look([{ ...mine[0], n: 14 }]), one.at + 150);
  for (let i = 2; i < 14 && l.state !== 'steady'; i++) l = d.feed(look([{ ...mine[0], n: 14 }], i), one.at + 150 * i);
  ok('one stack each: another number is another player', l.state === 'steady' && l.stacks[0].parts[0].n === 14, l.state);
}
{
  // left out: what is in the picture is not the next one's either
  const c = new LiveCount(chips);
  c.feed(look(mine), 0);
  c.feed(look(mine), 150);
  c.pass();
  const { l } = watch(c, mine, 300, 10);
  ok('the stacks of somebody who is left out are nobody\'s', l?.state === 'taken', l?.state);
  for (let t = 2000; t < 3000; t += 150) c.feed(none, t);
  ok('...and the next ones are counted', watch(c, yours, 3000, 14).l?.state === 'steady');
}
{
  // a hand in front of one stack for a moment
  const c = new LiveCount(chips);
  c.feed(look(yours), 0);
  c.feed(look(yours, 2), 150);
  let l = c.feed(look([yours[0], yours[2]], 4), 300);
  ok('a stack that is hidden for a moment keeps the count open', l.state === 'counting' && l.stacks.length === 3, `${l.state} ${l.stacks.length}`);
  for (let i = 3; i < 10 && l.state === 'counting'; i++) l = c.feed(look(yours, 2 * i), i * 150);
  ok('...and is back in it afterwards', l.state === 'steady' && l.stacks.length === 3);
}
{
  const c = new LiveCount(chips);
  let l = c.feed(look([{ ...mine[0], p: 0.5 }]), 0);
  for (let i = 1; i < 30; i++) l = c.feed(look([{ ...mine[0], p: 0.45, say: i % 2 ? 8 : 9 }]), i * 150);
  ok('a stack that says something else every time never becomes a count', l.state === 'counting' && l.stuck, `${l.state} ${l.stacks[0].p}`);
  c.reset();
  ok('starting over forgets it', c.feed(none, 9000).state === 'empty');
}

{
  // what is not in the picture must not be forgotten
  const c = new LiveCount(chips);
  const edge = watch(c, [{ x: 70, color: 'red', n: 8 }, { x: 200, color: 'green', n: 12 }], 0, 30, () => 0);
  ok('a stack right at the edge: there may be another one beside it', edge.l === null);
  ok('...and it says so', c.feed(look([{ x: 70, color: 'red', n: 8 }, { x: 200, color: 'green', n: 12 }]), 5000).why === 'edge');
  const d = new LiveCount(chips);
  let l = d.feed(look(mine, 0, 0, 0.4), 0);
  for (let i = 1; i < 25; i++) l = d.feed(look(mine, 0, 0, 0.4), i * 150);
  ok('chips behind the stacks: it says so, and does not call it steady', l.state === 'counting' && l.why === 'stray', `${l.state} ${l.why}`);
  for (let i = 25; i < 32 && l.state === 'counting'; i++) l = d.feed(look(mine), i * 150);
  ok('...until they have been moved', l.state === 'steady');
  const tube = new LiveCount(chips);
  l = tube.feed(look(mine), 0);
  for (let i = 1; i < 12 && l.state === 'counting'; i++) l = tube.feed(look(mine, 0, 0, 0.4, [33, 47, 111]), i * 150);
  ok('a blue tube behind them is not a chip of this set', l.state === 'steady', `${l.state} ${l.why}`);
  // one look with a hand in it does not matter
  const e = new LiveCount(chips);
  e.feed(look(mine), 0);
  e.feed(look(mine, 0, 0, 0.9), 150);
  l = e.feed(look(mine), 300);
  for (let i = 3; i < 8 && l.state === 'counting'; i++) l = e.feed(look(mine), i * 150);
  ok('a hand that passes by does not', l.state === 'steady');
}
{
  // the phone is still on its way: other stacks may be about to come into the picture
  const c = new LiveCount(chips);
  const { l } = watch(c, [{ x: 200, color: 'red', n: 8 }, { x: 320, color: 'green', n: 12 }], 0, 9, (i) => i * 55);
  ok('nothing is steady while the phone moves', l === null, l?.state);
}
{
  // fairly sure is good enough after a while, but not at once
  const c = new LiveCount(chips);
  const { looks } = watch(c, [{ ...mine[0], p: 0.62 }], 0, 40);
  ok('a number that stays fairly sure is steady later', looks > 8 && looks < 40, `${looks}`);
}

if (failed) throw new Error(`${failed} failed`);
console.log('live count: all good');
