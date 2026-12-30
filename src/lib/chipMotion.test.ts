import assert from 'node:assert/strict';
import { follow, landsAfter, pose, restsAfter, slidePose, throwPose, throwTo } from './chipMotion.ts';

const near = (a: number, b: number, eps: number, what: string) => assert.ok(Math.abs(a - b) <= eps, `${what}: ${a} is not ${b}`);

for (let seed = 1; seed < 40; seed++) {
  const from = pose(-9, 1.4, 6, 0.3);
  const to = pose(8 - seed / 10, 0.35, -7, 1.1);
  const t = throwTo(from, to, seed);
  const p = pose();

  throwPose(t, 0, p);
  near(p.x, from.x, 1e-9, 'starts where it lay');
  near(p.y, from.y, 1e-9, 'starts where it lay');

  // it touches down on its pile, not beside it, and not before
  throwPose(t, landsAfter(t) - 1e-6, p);
  near(p.x, to.x, 1e-3, 'lands on the pile');
  near(p.z, to.z, 1e-3, 'lands on the pile');
  near(p.y, to.y, 1e-3, 'lands on the pile');

  // never through the pile, never a jump, and it settles exactly
  let last = { ...p };
  for (let s = landsAfter(t); s < restsAfter(t); s += 0.004) {
    throwPose(t, s, p);
    assert.ok(p.y >= to.y - 1e-6, `sinks into the pile at ${s}`);
    assert.ok(Math.abs(p.y - last.y) < 0.32, `jumps at ${s}: ${last.y} to ${p.y}`);
    last = { ...p };
  }
  assert.equal(throwPose(t, restsAfter(t), p), true);
  assert.deepEqual(p, to);
}

// the wobble gets flatter and faster: the time for one more turn shrinks
{
  const t = throwTo(pose(0, 1, 0), pose(5, 0, 0), 7);
  const p = pose();
  const at = (s: number) => (throwPose(t, landsAfter(t) + s, p), { ...p });
  const early = at(0.12).dir - at(0.06).dir;
  const late = at(0.38).dir - at(0.32).dir;
  assert.ok(late > early * 1.15, `${late} is not faster than ${early}`);
  assert.ok(at(0.3).lean < at(0.05).lean);
}

{
  const p = pose();
  slidePose(pose(1, 0, 1), pose(4, 1, 2), 0, p);
  near(p.x, 1, 1e-9, 'slide start');
  assert.equal(slidePose(pose(1, 0, 1), pose(4, 1, 2), 1, p), true);
  near(p.x, 4, 1e-9, 'slide end');
}

// what hangs on the finger gets there, never past it, whatever the frame rate
for (const dt of [1 / 120, 1 / 60, 1 / 15]) {
  let x = 0;
  let v = 0;
  for (let s = 0; s < 1; s += dt) {
    [x, v] = follow(x, v, 10, 22, dt);
    assert.ok(x <= 10 + 1e-6, `past the finger at ${dt}`);
  }
  near(x, 10, 0.01, `arrives at ${dt}`);
}
console.log('chipMotion ok');
