/**
 * Where everything on the table view is: the table's own size, the eye that looks at it,
 * and everybody's place round it.
 *
 * The picture is real 3D (table3d/scene.ts), but the names, the amounts and everything a
 * finger can touch are ordinary buttons on top of it. Both have to agree on where a player
 * sits, so the camera is worked out here, in plain numbers, and handed to both.
 *
 * One unit is one chip RADIUS. x goes to the right, y up, z towards the eye. The table is as
 * long as the window lets it be: tall on a closed phone, wide on a television.
 *
 * Pure: tableFit.test.ts.
 */
export interface Vec {
  x: number;
  y: number;
  z: number;
}

/** A place on the rail. (nx, nz) points outwards. */
export interface RailPoint {
  x: number;
  z: number;
  nx: number;
  nz: number;
}

export interface TableFit {
  w: number;
  h: number;
  /** the felt: half its width, half its length, and the radius of its corners */
  a: number;
  b: number;
  r: number;
  /** the eye: what it looks at, how far off, how steeply (radians above the table) */
  target: Vec;
  dist: number;
  elev: number;
  /** vertical field of view, degrees */
  fov: number;
  /** pixels a chip radius has in the middle of the table */
  px: number;
}

/** more people than places round a table a thumb can hit: the list takes over */
export const TABLE_MAX = 10;
/** the padded edge everybody leans on, in chip radii */
export const RAIL_W = 3.1;
export const RAIL_H = 0.95;
/** the players' tokens lie on it */
export const TOKEN_R = 1.72;
/** the case: how deep it is, and the gap between it and the table */
export const CASE_D = 2.7;
export const CASE_GAP = 1.1;
export const CASE_Y = -1.1;
/** how high a hand carries chips over the cloth */
export const HAND_Y = 2.6;

const FOV = 24;
const RAD = Math.PI / 180;

const focal = (h: number, fov: number) => h / 2 / Math.tan((fov * RAD) / 2);

/** A point of the table in pixels of the window, and how far it is from the eye. */
export function project(f: Pick<TableFit, 'w' | 'h' | 'target' | 'dist' | 'elev' | 'fov'>, p: Vec): { x: number; y: number; depth: number } {
  const s = Math.sin(f.elev);
  const c = Math.cos(f.elev);
  const dx = p.x - f.target.x;
  const dy = p.y - f.target.y;
  const dz = p.z - f.target.z;
  const depth = f.dist - dy * s - dz * c;
  const k = focal(f.h, f.fov) / Math.max(0.001, depth);
  return { x: f.w / 2 + dx * k, y: f.h / 2 - (dy * c - dz * s) * k, depth };
}

/** The point at height `y` that is seen at this pixel. */
export function unproject(f: Pick<TableFit, 'w' | 'h' | 'target' | 'dist' | 'elev' | 'fov'>, px: number, py: number, y = 0): Vec {
  const s = Math.sin(f.elev);
  const c = Math.cos(f.elev);
  const F = focal(f.h, f.fov);
  const u = (px - f.w / 2) / F;
  const v = (f.h / 2 - py) / F;
  // eye + t * (right*u + up*v + forward)
  const eye = { x: f.target.x, y: f.target.y + f.dist * s, z: f.target.z + f.dist * c };
  const dir = { x: u, y: v * c - s, z: -v * s - c };
  const t = (y - eye.y) / (Math.abs(dir.y) < 1e-6 ? -1e-6 : dir.y);
  return { x: eye.x + dir.x * t, y, z: eye.z + dir.z * t };
}

/** `n` points along the table's edge at `off` outside the felt, clockwise as seen, from the
 *  middle of the near end. Evenly spaced; the last one is not the first again. */
export function railPath(a: number, b: number, r: number, off: number, n: number): RailPoint[] {
  const A = a + off;
  const B = b + off;
  const R = Math.min(r + off, A, B);
  const sx = A - R;
  const sz = B - R;
  const arc = (Math.PI / 2) * R;
  const parts = [sx, arc, 2 * sz, arc, 2 * sx, arc, 2 * sz, arc, sx];
  const total = parts.reduce((s, x) => s + x, 0);
  const at = (d: number): RailPoint => {
    let i = 0;
    while (i < parts.length - 1 && d > parts[i]) d -= parts[i++];
    const turn = (cx: number, cz: number, from: number): RailPoint => {
      const t = from + d / Math.max(1e-6, R);
      return { x: cx + Math.cos(t) * R, z: cz + Math.sin(t) * R, nx: Math.cos(t), nz: Math.sin(t) };
    };
    switch (i) {
      case 0: return { x: -d, z: B, nx: 0, nz: 1 };
      case 1: return turn(-sx, sz, Math.PI / 2);
      case 2: return { x: -A, z: sz - d, nx: -1, nz: 0 };
      case 3: return turn(-sx, -sz, Math.PI);
      case 4: return { x: -sx + d, z: -B, nx: 0, nz: -1 };
      case 5: return turn(sx, -sz, Math.PI * 1.5);
      case 6: return { x: A, z: -sz + d, nx: 1, nz: 0 };
      case 7: return turn(sx, sz, 0);
      default: return { x: sx - d, z: B, nx: 0, nz: 1 };
    }
  };
  return Array.from({ length: n }, (_, i) => at((i / n) * total));
}

/** How big a chip is on a phone: a share of the width, within what is readable. */
export const chipPx = (w: number) => Math.max(10.5, Math.min(18, w * 0.0325));

/** The table that fills this window. `caseRoom`: leave room for the case in front of it. */
export function fitTable(w: number, h: number, opts: { caseRoom?: boolean; px?: number; elev?: number; top?: number; side?: number; bottom?: number } = {}): TableFit {
  const caseRoom = opts.caseRoom ?? true;
  const px = opts.px ?? chipPx(w);
  const elev = (opts.elev ?? 57) * RAD;
  const top = opts.top ?? 8;
  const side = opts.side ?? 5;
  const bottom = opts.bottom ?? 6;
  const fov = FOV;
  const dist = focal(h, fov) / px;
  const base = { w, h, dist, elev, fov };
  const see = (tz: number, p: Vec) => project({ ...base, target: { x: 0, y: 0, z: tz } }, p);

  /* How long: the far end's tokens touch the top of the window, the case (or the near rail)
     the bottom. Two wishes, two unknowns, both one-way streets: halve the interval. */
  const nearEdge = (b: number): Vec =>
    caseRoom ? { x: 0, y: CASE_Y, z: b + RAIL_W + CASE_GAP + CASE_D } : { x: 0, y: -1.6, z: b + RAIL_W };
  const farEdge = (b: number): Vec => ({ x: 0, y: RAIL_H + 0.6, z: -b - RAIL_W });
  const centre = (b: number) => {
    let lo = -80;
    let hi = 80;
    for (let i = 0; i < 40; i++) {
      const tz = (lo + hi) / 2;
      // looking further back moves the picture down
      if (see(tz, farEdge(b)).y - top > h - bottom - see(tz, nearEdge(b)).y) lo = tz;
      else hi = tz;
    }
    return (lo + hi) / 2;
  };
  let lo = 4;
  let hi = 90;
  for (let i = 0; i < 40; i++) {
    const b = (lo + hi) / 2;
    if (see(centre(b), farEdge(b)).y > top) lo = b;
    else hi = b;
  }
  const b = (lo + hi) / 2;
  const target = { x: 0, y: 0, z: centre(b) };

  // how wide: the near end is the widest thing in the picture
  let la = 3;
  let ha = 120;
  for (let i = 0; i < 40; i++) {
    const a = (la + ha) / 2;
    const r = corner(a, b);
    const left = Math.min(...railPath(a, b, r, RAIL_W, 96).map((p) => project({ ...base, target }, { x: p.x, y: 0, z: p.z }).x));
    if (left > side) la = a;
    else ha = a;
  }
  const a = (la + ha) / 2;
  return { ...base, a, b, r: corner(a, b), target, px };
}

/** Where the middle of the print lies: on a long table a little towards the eye, where the
 *  far end's chips leave the most room; on a short one in the middle. */
export const printZ = (f: Pick<TableFit, 'a' | 'b'>) => (f.b > f.a * 1.25 ? f.b * 0.12 : -f.b * 0.04);

/** Round ends, but not a racetrack: a hair of straight edge stays at the short side. */
const corner = (a: number, b: number) => Math.min(a, b) * 0.9;

export interface Seat extends RailPoint {
  /** the token's middle, in pixels */
  sx: number;
  sy: number;
  /** At the far end the name stands above the token and the chips below it, along the sides
   *  the name stands below and the chips beside it: names outside, chips inside. */
  side: 'left' | 'right' | 'top';
}

/**
 * Everybody's place: evenly along the rail AS IT IS SEEN, because the far end is smaller in
 * the picture and names need the same room everywhere. The near end is kept free for the
 * case the chips come out of (`gap`, in pixels to either side of the middle).
 */
export function seatsRound(fit: TableFit, n: number, gap: number): Seat[] {
  if (n <= 0) return [];
  const ring = railPath(fit.a, fit.b, fit.r, RAIL_W * 0.52, 720);
  const pts = [...ring, ring[0]];
  const seen = pts.map((p) => project(fit, { x: p.x, y: RAIL_H, z: p.z }));
  const len = [0];
  for (let i = 1; i < pts.length; i++) len.push(len[i - 1] + Math.hypot(seen[i].x - seen[i - 1].x, seen[i].y - seen[i - 1].y));
  const total = len[len.length - 1];
  const room = total - 2 * gap;
  /** the point this far along, between two samples */
  const at = (d: number) => {
    let i = 1;
    while (i < len.length - 1 && len[i] < d) i++;
    const k = (d - len[i - 1]) / Math.max(1e-9, len[i] - len[i - 1]);
    const mix = (u: number, v: number) => u + (v - u) * k;
    const [p, q] = [pts[i - 1], pts[i]];
    return {
      x: mix(p.x, q.x), z: mix(p.z, q.z), nx: mix(p.nx, q.nx), nz: mix(p.nz, q.nz),
      sx: mix(seen[i - 1].x, seen[i].x), sy: mix(seen[i - 1].y, seen[i].y),
    };
  };
  return Array.from({ length: n }, (_, i) => {
    const p = at(gap + ((i + 0.5) / n) * room);
    const side = p.nz < -0.5 ? 'top' : p.x < 0 ? 'left' : 'right';
    return { ...p, side } as Seat;
  });
}

/** How far a point lies inside the felt's edge (negative: on the rail or beyond). */
export function insideFelt(fit: Pick<TableFit, 'a' | 'b' | 'r'>, x: number, z: number): number {
  const qx = Math.abs(x) - (fit.a - fit.r);
  const qz = Math.abs(z) - (fit.b - fit.r);
  return fit.r - (Math.hypot(Math.max(qx, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qz), 0));
}

/** A name, an amount and a result under one another, at letter size 1, in pixels. */
const PLATE = { w: 104, h: 63 };

export interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** Where somebody's name stands: outside the chips, inside the window. */
export function plateOf(fit: TableFit, seat: Seat, s: number): Rect {
  const r = TOKEN_R * fit.px;
  const width = Math.round(PLATE.w * s);
  const height = Math.round(PLATE.h * s);
  const nudge = seat.side === 'left' ? 6 : seat.side === 'right' ? -6 : 0;
  return {
    left: Math.max(4, Math.min(fit.w - width - 4, seat.sx - width / 2 + nudge)),
    top: seat.side === 'top' ? Math.max(1, seat.sy - r * 0.96 - height) : seat.sy + r * 0.98,
    width,
    height,
  };
}

export interface Laid {
  fit: TableFit;
  seats: Seat[];
  /** how big the letters are, 1 = on a closed phone with six at the table */
  s: number;
}

/**
 * The table for this window and this many people: as big as it gets with nobody's name on
 * somebody else's. Eight on the short side of an open Fold need smaller chips and letters
 * than four; how much smaller is tried out, not guessed. `chip`: smaller chips beside letters
 * of the same size, which leaves more cloth (the wall does that, lib/tableWall).
 */
export function layTable(w: number, h: number, n: number, chip = 1): Laid {
  const base = chipPx(w) * chip;
  const big = Math.min(1.12, Math.max(0.9, chipPx(w) / 13.4));
  let last: Laid | null = null;
  for (let k = 1; k > 0.6; k -= 0.05) {
    const s = Math.max(0.8, big * (1 - (1 - k) * 0.8));
    const fit = fitTable(w, h, { px: base * k, top: n ? PLATE.h * s + 4 : 16 });
    // moving everybody up a little from the case costs nothing; smaller letters do
    for (const gap of [0.3, 0.36, 0.42]) {
      last = { fit, seats: seatsRound(fit, n, w * gap), s };
      if (!crowded(last)) return last;
    }
  }
  return last!;
}

/** Does a name stand on another one, on somebody's token, or on the case? */
export function crowded({ fit, seats, s }: Laid): boolean {
  const r = TOKEN_R * fit.px * 0.92;
  const plates = seats.map((x) => plateOf(fit, x, s));
  const table = project(fit, { x: 0, y: CASE_Y + 0.5, z: fit.b + RAIL_W + CASE_GAP }).y;
  if (plates.some((p) => p.top + p.height > table + 4)) return true;
  return plates.some((p, i) =>
    seats.some((q, j) => {
      if (i === j) return false;
      const o = plates[j];
      if (p.left < o.left + o.width + 1 && o.left < p.left + p.width + 1 && p.top < o.top + o.height && o.top < p.top + p.height) return true;
      const dx = Math.max(p.left - q.sx, 0, q.sx - p.left - p.width);
      const dy = Math.max(p.top - q.sy, 0, q.sy - p.top - p.height);
      return Math.hypot(dx, dy) < r;
    }),
  );
}

type Spot = { x: number; z: number };

/**
 * The middle of everybody's chips, when they have piles standing at `spots` (relative, in
 * chip radii): beside or below the token, and as far in as it takes for every pile to stand
 * on the cloth. Where two big stacks meet in a corner they make room for each other, which
 * is what people do.
 */
export function chipsRound(fit: TableFit, seats: Seat[], spots: Spot[][]): Vec[] {
  return makeRoom(fit, spots, seats.map((seat, i): Vec => {
    const half = spots[i].reduce((m, s) => Math.max(m, Math.abs(s.x)), 0) + 1;
    const deep = spots[i].reduce((m, s) => Math.max(m, Math.abs(s.z)), 0) + 1;
    return seat.side === 'top'
      ? { x: seat.x * 0.95, y: 0, z: seat.z + TOKEN_R + 0.75 + deep }
      : { x: seat.x + (seat.side === 'left' ? 1 : -1) * (TOKEN_R + 0.45 + half), y: 0, z: seat.z - 0.55 };
  }));
}

/** Everybody's chips from where they would like to stand to where they can. */
export function makeRoom(fit: TableFit, spots: Spot[][], wish: Vec[]): Vec[] {
  const at = wish.map((v) => ({ ...v }));
  const settle = (i: number) => {
    const p = at[i];
    for (let k = 0; k < 60; k++) {
      if (spots[i].every((s) => insideFelt(fit, p.x + s.x, p.z + s.z) > 1.12)) return;
      const l = Math.hypot(p.x, p.z) || 1;
      p.x -= (p.x / l) * 0.2;
      p.z -= (p.z / l) * 0.2;
    }
  };
  at.forEach((_, i) => settle(i));
  for (let round = 0; round < 60; round++) {
    let moved = false;
    for (let i = 0; i < at.length; i++) {
      for (let j = i + 1; j < at.length; j++) {
        let near = Infinity;
        for (const u of spots[i]) for (const v of spots[j]) near = Math.min(near, Math.hypot(at[i].x + u.x - at[j].x - v.x, at[i].z + u.z - at[j].z - v.z));
        if (near >= 2.3) continue;
        const dx = at[j].x - at[i].x;
        const dz = at[j].z - at[i].z;
        const l = Math.hypot(dx, dz) || 1;
        for (const [k, dir] of [[i, -1], [j, 1]]) {
          at[k].x += (dx / l) * 0.12 * dir;
          at[k].z += (dz / l) * 0.12 * dir;
        }
        moved = true;
      }
    }
    if (!moved) break;
    at.forEach((_, i) => settle(i));
  }
  return at;
}
