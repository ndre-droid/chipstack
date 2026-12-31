import assert from 'node:assert/strict';
import { TablePace } from './tablePace.ts';

/** a device on which a picture costs so much whatever its size, and so much per dot on top */
const run = (p: TablePace, fixed: number, perDot: number, frames: number) => {
  let last = 0;
  for (let i = 0; i < frames; i++) {
    last = Math.max(16.7, fixed + perDot * p.ratio ** 2);
    p.tick(last);
  }
  return last;
};

// a phone that keeps up is left alone
{
  const p = new TablePace(2.5, 1.25, false);
  p.start();
  run(p, 2, 1.5, 300);
  assert.equal(p.ratio, 2.5);
}
// a television that does not gets fewer dots, until it does
{
  const p = new TablePace(2, 0.7, true);
  p.start();
  const ms = run(p, 8, 22, 200);
  assert.ok(ms <= 30, `still ${ms.toFixed(0)} ms a picture`);
  assert.ok(p.ratio >= 0.7 && p.ratio < 1.2);
  assert.equal(p.stills, false);
  // and it does not creep down any further
  const r = p.ratio;
  run(p, 8, 22, 400);
  assert.equal(p.ratio, r);
}
// one that cannot at any size stands still rather than stutter; a phone never gives up
{
  const p = new TablePace(2, 0.7, true);
  p.start();
  run(p, 220, 40, 60);
  assert.equal(p.stills, true);
  const q = new TablePace(2, 1.25, false);
  q.start();
  run(q, 220, 40, 60);
  assert.equal(q.stills, false);
  assert.equal(q.ratio, 1.25);
}
// a hiccup or two is not a slow device
{
  const p = new TablePace(2, 1, true);
  for (let k = 0; k < 6; k++) {
    p.start();
    for (const ms of [180, 90, 17, 17, 900, 17, 17, 17, 60, 17, 17, 17]) p.tick(ms);
  }
  assert.equal(p.ratio, 2);
}

// but a second for every picture is one, and it is found out after a few of them
{
  const p = new TablePace(2.5, 1.25, false);
  p.start();
  run(p, 100, 160, 12);
  assert.ok(p.ratio < 1.5, `${p.ratio}`);
  const q = new TablePace(2, 0.7, true);
  q.start();
  run(q, 900, 100, 14);
  assert.equal(q.stills, true);
}

console.log('tablePace: ok');
