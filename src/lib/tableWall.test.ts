import assert from 'node:assert/strict';
import { crowded, layTable, plateOf, project } from './tableFit.ts';
import { enlarge, freeMiddle, layWall } from './tableWall.ts';

const near = (x: number, y: number, eps: number, what: string) => assert.ok(Math.abs(x - y) <= eps, `${what}: ${x} is not ${y}`);

// twice the window is the same picture, twice as big
{
  const a = layTable(720, 460, 6);
  const b = enlarge(a, 2);
  for (const p of [{ x: 0, y: 0, z: 0 }, { x: 7, y: 1, z: -5 }, { x: -12, y: 0, z: 9 }]) {
    const u = project(a.fit, p);
    const v = project(b.fit, p);
    near(v.x, u.x * 2, 1e-6, 'x');
    near(v.y, u.y * 2, 1e-6, 'y');
  }
  a.seats.forEach((s, i) => {
    near(b.seats[i].sx, s.sx * 2, 1e-9, 'seat');
    const [p, q] = [plateOf(a.fit, s, a.s), plateOf(b.fit, b.seats[i], b.s)];
    near(q.width, p.width * 2, 1.01, 'plate');
  });
}

/* Everybody is in the same direction on the phone and on the wall: first the one to the left
   of the case, then clockwise. */
const way = (x: number, y: number) => ((Math.atan2(y, x) * 180) / Math.PI + 360 - 90) % 360;
for (const [w, h] of [[1440, 920], [1440, 780], [1760, 900], [1180, 700], [960, 560]]) {
  for (let n = 1; n <= 10; n++) {
    const wall = layWall(w, h, n, { w: w * 0.34, h: h * 0.32 });
    const phone = layTable(412, 612, n);
    assert.equal(wall.seats.length, n);
    const turn = wall.seats.map((s) => way(s.x / wall.fit.a, s.z / wall.fit.b));
    const same = phone.seats.map((s) => way(s.x / phone.fit.a, s.z / phone.fit.b));
    turn.forEach((d, i) => {
      if (i) assert.ok(d > turn[i - 1], `${w}x${h}, ${n}: not clockwise`);
      assert.ok(Math.abs(d - same[i]) < 45, `${w}x${h}, ${n} players: ${i} sits at ${Math.round(d)}° on the wall and at ${Math.round(same[i])}° on the phone`);
    });
    // nobody's name on somebody else's, and all of it in the picture
    assert.ok(!crowded(enlarge(wall, 1 / wall.k)), `${w}x${h}, ${n} players: names on top of each other`);
    wall.seats.forEach((s) => {
      const p = plateOf(wall.fit, s, wall.s);
      assert.ok(p.left >= 0 && p.top >= 0 && p.left + p.width <= w + 0.5 && p.top + p.height <= h, 'outside');
    });
    // and the blinds have somewhere to stand
    const m = wall.middle;
    near(m.left + m.width / 2, w / 2, 0.01, 'the middle is the middle');
    assert.ok(m.width > w * 0.3 && m.height > h * 0.24, `${w}x${h}, ${n} players: only ${Math.round(m.width)}x${Math.round(m.height)} for the blinds`);
  }
}

// held upright (this view on a phone) the names stand beside the blinds, not on them
for (const [w, h] of [[392, 569], [392, 520], [800, 640], [430, 600]]) {
  for (let n = 1; n <= 10; n++) {
    const wall = layWall(w, h, n, { w: w * 0.42, h: Math.min(h * 0.4, w * 0.35) });
    const m = wall.middle;
    assert.ok(m.width > w * 0.24 && m.height > h * 0.1, `${w}x${h}, ${n} players: only ${Math.round(m.width)}x${Math.round(m.height)} for the blinds`);
    for (const s of wall.seats) {
      const p = plateOf(wall.fit, s, wall.s);
      const apart = p.left + p.width <= m.left + 0.5 || p.left >= m.left + m.width - 0.5 || p.top + p.height <= m.top + 0.5 || p.top >= m.top + m.height - 0.5;
      assert.ok(apart, `${w}x${h}, ${n} players: a name on the blinds`);
    }
  }
}

// chips in the way make the place smaller, never bigger, and it never lies on them
{
  const l = enlarge(layTable(720, 460, 6), 2);
  const free = freeMiddle(l.fit, [], 1.6);
  const heap = { at: { x: 0, z: -l.fit.b * 0.5 }, spots: [{ x: -2.1, z: 0 }, { x: 0, z: 0 }, { x: 2.1, z: 0 }], tall: 6 };
  const less = freeMiddle(l.fit, [heap], 1.6);
  assert.ok(Math.min(less.width / 1.6, less.height) < Math.min(free.width / 1.6, free.height));
  const foot = project(l.fit, { x: 0, y: 0, z: heap.at.z }).y;
  assert.ok(less.top > foot, 'written under the chips');
}

console.log('tableWall: ok');
