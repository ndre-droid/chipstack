import assert from 'node:assert/strict';
import { pileSpots } from './chipPiles.ts';
import { CASE_D, CASE_GAP, CASE_Y, chipsRound, crowded, fitTable, insideFelt, layTable, plateOf, project, railPath, RAIL_H, RAIL_W, seatsRound, unproject } from './tableFit.ts';

/** the closed Fold, an S22, the open Fold's page, an old small phone, a television */
const WINDOWS: [number, number][] = [[412, 600], [360, 520], [484, 560], [320, 440], [1380, 900]];
const near = (x: number, y: number, eps: number, what: string) => assert.ok(Math.abs(x - y) <= eps, `${what}: ${x} is not ${y}`);

for (const [w, h] of WINDOWS) {
  const f = fitTable(w, h);
  const name = `${w}x${h}`;

  // the whole table and the case are in the picture, and they fill it
  const rail = railPath(f.a, f.b, f.r, RAIL_W, 200).map((p) => project(f, { x: p.x, y: 0, z: p.z }));
  near(Math.min(...rail.map((p) => p.x)), 5, 1.5, `${name} left edge`);
  near(Math.max(...rail.map((p) => p.x)), w - 5, 1.5, `${name} right edge`);
  near(project(f, { x: 0, y: RAIL_H + 0.6, z: -f.b - RAIL_W }).y, 8, 1.5, `${name} far end`);
  near(project(f, { x: 0, y: CASE_Y, z: f.b + RAIL_W + CASE_GAP + CASE_D }).y, h - 6, 1.5, `${name} case`);

  // seeing and touching are the same thing backwards
  for (const p of [{ x: 0, y: 0, z: 0 }, { x: 4, y: 0, z: -7 }, { x: -9, y: 2, z: 5 }]) {
    const s = project(f, p);
    const back = unproject(f, s.x, s.y, p.y);
    near(back.x, p.x, 1e-6, `${name} x`);
    near(back.z, p.z, 1e-6, `${name} z`);
  }

  // everybody is in the window, nobody sits on somebody else, nobody in front of the case
  for (let n = 1; n <= 10; n++) {
    const seats = seatsRound(f, n, w * 0.3);
    assert.equal(seats.length, n);
    for (const s of seats) {
      assert.ok(s.sx > 0 && s.sx < w && s.sy > 0 && s.sy < h, `${name}, ${n} players: one is outside`);
    }
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
      const d = Math.hypot(seats[i].sx - seats[j].sx, seats[i].sy - seats[j].sy);
      assert.ok(d > (n <= 8 ? 72 : 58) * Math.min(1, w / 412), `${name}, ${n} players: ${i} and ${j} are ${Math.round(d)} px apart`);
    }
    // however big a stack is, every pile of it stands on the cloth, and on nobody else's
    for (let k = 1; k <= (n <= 6 ? 6 : 4); k++) {
      const at = chipsRound(f, seats, seats.map(() => pileSpots(k)));
      const all = at.map((c) => pileSpots(k).map((o) => ({ x: c.x + o.x, z: c.z + o.z })));
      all.flat().forEach((q) => assert.ok(insideFelt(f, q.x, q.z) > 0.9, `${name}, ${n} players, ${k} piles: one is on the rail`));
      for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
        const gap = Math.min(...all[i].flatMap((u) => all[j].map((v) => Math.hypot(u.x - v.x, u.z - v.z))));
        assert.ok(gap > (n <= 8 && w > 330 ? 2 : 1.2), `${name}, ${n} players, ${k} piles: ${i} and ${j} share chips (${gap.toFixed(2)})`);
      }
    }
    // left and right mirror each other
    for (let i = 0; i < n; i++) near(seats[i].sx + seats[n - 1 - i].sx, w, 2, `${name}, ${n} players: lopsided`);
  }
}

/* Nobody's name on somebody else's: closed and open Fold (with and without the clock beside
   the table), S22, for every number of people a home game has. */
for (const [w, h] of [[412, 612], [412, 560], [360, 520], [452, 452], [452, 540], [760, 540], [629, 640]] as [number, number][]) {
  for (let n = 1; n <= 10; n++) {
    const laid = layTable(w, h, n);
    if (n <= 8) assert.ok(!crowded(laid), `${w}x${h}, ${n} players: names on top of each other at ${laid.s.toFixed(2)}`);
    assert.ok(laid.s >= 0.8, 'letters too small to read');
    for (const s of laid.seats) {
      const p = plateOf(laid.fit, s, laid.s);
      assert.ok(p.left >= 0 && p.left + p.width <= w && p.top >= 0 && p.top + p.height <= h, `${w}x${h}, ${n} players: a name leaves the window`);
    }
  }
}

// clockwise from the near end: the first one sits on the left, the last on the right
const s = seatsRound(fitTable(412, 600), 6, 120);
assert.ok(s[0].sx < 206 && s[5].sx > 206 && s[0].sy > s[1].sy && s[1].sy > s[2].sy);
console.log('tableFit ok');
