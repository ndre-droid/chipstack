/**
 * The shapes: turned on a lathe (chips, tokens) or drawn along the table's edge (rail,
 * trim, wood). Written out by hand because both need what three's own helpers do not give:
 * edges that stay sharp where they are meant to, and shadows baked into the seams.
 */
import * as THREE from 'three';
import type { RailPoint } from '../lib/tableFit';

/** A step of an outline. `sharp`: the surface before and after it are two surfaces. */
export interface Step {
  /** along the outside (lathe: radius), and up */
  u: number;
  v: number;
  /** how much light gets here, 1 = all */
  ao?: number;
  sharp?: boolean;
}

/** The outline with one normal per point, doubled where it is sharp. */
function outline(steps: Step[]): { u: number; v: number; nu: number; nv: number; ao: number; t: number }[] {
  const seg = steps.slice(1).map((s, i) => {
    const du = s.u - steps[i].u;
    const dv = s.v - steps[i].v;
    const l = Math.hypot(du, dv) || 1;
    return { nu: -dv / l, nv: du / l, l };
  });
  const out: ReturnType<typeof outline> = [];
  let t = 0;
  steps.forEach((s, i) => {
    const before = seg[i - 1];
    const after = seg[i];
    const push = (n: { nu: number; nv: number }) => out.push({ u: s.u, v: s.v, nu: n.nu, nv: n.nv, ao: s.ao ?? 1, t });
    if (before && after && !s.sharp) {
      const nu = before.nu + after.nu;
      const nv = before.nv + after.nv;
      const l = Math.hypot(nu, nv) || 1;
      push({ nu: nu / l, nv: nv / l });
    } else {
      if (before) push(before);
      if (after) push(after);
    }
    if (after) t += after.l;
  });
  return out;
}

/** Turned about the upright axis. Steps run from the middle of the top, outwards and down. */
export function lathe(steps: Step[], around: number): THREE.BufferGeometry {
  const o = outline(steps);
  const pos: number[] = [];
  const nor: number[] = [];
  const col: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i <= around; i++) {
    const a = (i / around) * Math.PI * 2;
    const c = Math.cos(a);
    const s = Math.sin(a);
    for (const p of o) {
      pos.push(c * p.u, p.v, s * p.u);
      nor.push(c * p.nu, p.nv, s * p.nu);
      col.push(p.ao, p.ao, p.ao);
      uv.push(i / around, p.t);
    }
  }
  weave(idx, around, o);
  return build(pos, nor, col, uv, idx);
}

/** Drawn along a closed line on the table. Steps run from the inside, over the top, outwards. */
export function sweep(path: RailPoint[], steps: Step[], scale = 1): THREE.BufferGeometry {
  const o = outline(steps);
  const pos: number[] = [];
  const nor: number[] = [];
  const col: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  let run = 0;
  for (let i = 0; i <= path.length; i++) {
    const p = path[i % path.length];
    if (i > 0) {
      const q = path[i - 1];
      run += Math.hypot(p.x - q.x, p.z - q.z);
    }
    for (const s of o) {
      pos.push(p.x + p.nx * s.u, s.v, p.z + p.nz * s.u);
      nor.push(p.nx * s.nu, s.nv, p.nz * s.nu);
      col.push(s.ao, s.ao, s.ao);
      uv.push(run * scale, s.t * scale);
    }
  }
  weave(idx, path.length, o);
  return build(pos, nor, col, uv, idx);
}

/** Both run clockwise as seen from above, from the inside out: one winding fits both. */
function weave(idx: number[], rings: number, o: { t: number }[]) {
  const m = o.length;
  for (let i = 0; i < rings; i++) {
    for (let j = 0; j < m - 1; j++) {
      if (o[j + 1].t === o[j].t) continue; // the two halves of a sharp edge
      const a = i * m + j;
      const b = a + m;
      idx.push(a, b, a + 1, b, b + 1, a + 1);
    }
  }
}

function build(pos: number[], nor: number[], col: number[], uv: number[], idx: number[]) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

/** A flat plate inside a closed line. */
export function plate(path: RailPoint[], y: number, scale: number): THREE.BufferGeometry {
  const pos = [0, y, 0];
  const nor = [0, 1, 0];
  const uv = [0, 0];
  const idx: number[] = [];
  path.forEach((p, i) => {
    pos.push(p.x, y, p.z);
    nor.push(0, 1, 0);
    uv.push(p.x * scale, p.z * scale);
    idx.push(0, ((i + 1) % path.length) + 1, i + 1);
  });
  return build(pos, nor, new Array(pos.length).fill(1), uv, idx);
}

/** chip: radius 1, this thick (3.4 mm to 19.5 mm, as the real ones) */
export const CHIP_H = 0.1744;

/** A chip with the seam between two of them already dark: at 5 pixels of thickness no
 *  light would find it. */
export const chipBody = () =>
  lathe(
    [
      { u: 0, v: CHIP_H },
      { u: 0.93, v: CHIP_H, sharp: true },
      { u: 0.985, v: CHIP_H * 0.84, ao: 0.8 },
      { u: 1, v: CHIP_H * 0.62 },
      { u: 1, v: CHIP_H * 0.36, ao: 0.92 },
      { u: 0.985, v: CHIP_H * 0.14, ao: 0.42 },
      { u: 0.94, v: 0, ao: 0.2, sharp: true },
      { u: 0, v: 0, ao: 0.6 },
    ],
    40,
  );

/** What a player is on the table: a heavy disc with a metal ring let into it. */
export const tokenBody = (r: number, h: number) =>
  lathe(
    [
      { u: 0, v: h * 0.86 },
      { u: r * 0.8, v: h * 0.86, sharp: true },
      { u: r * 0.93, v: h },
      { u: r, v: h * 0.72 },
      { u: r, v: h * 0.2, ao: 0.7 },
      { u: r * 0.95, v: 0, ao: 0.35 },
    ],
    56,
  );

export const tokenRing = (r: number, h: number) => {
  const mid = r * 0.86;
  const thick = r * 0.075;
  const steps: Step[] = [];
  for (let i = 0; i <= 8; i++) {
    const a = Math.PI - (i / 8) * Math.PI;
    steps.push({ u: mid + Math.cos(a) * thick * 1.25, v: h * 0.9 + Math.sin(a) * thick });
  }
  return lathe(steps, 56);
};

/** The padded edge, from the felt up and over to the outside. */
export function railProfile(w: number, h: number): Step[] {
  const steps: Step[] = [{ u: 0, v: -0.05, ao: 0.25 }];
  const n = 18;
  for (let i = 0; i <= n; i++) {
    const a = Math.PI - (i / n) * Math.PI;
    // fuller than half a circle: a cushion, not a pipe
    const c = Math.cos(a);
    const s = Math.sin(a) ** 0.62;
    steps.push({ u: w / 2 + (Math.sign(c) * Math.abs(c) ** 0.86 * w) / 2, v: s * h, ao: 0.45 + 0.55 * Math.min(1, s * 1.35) });
  }
  steps.push({ u: w - 0.12, v: -0.42, ao: 0.4 });
  return steps;
}

export const skirtProfile = (w: number): Step[] => [
  { u: w - 0.14, v: -0.36, ao: 0.4 },
  { u: w + 0.02, v: -0.44, ao: 0.9 },
  { u: w - 0.04, v: -0.75 },
  { u: w - 0.24, v: -0.95, ao: 0.75 },
  { u: w - 0.3, v: -2.1, ao: 0.35 },
];

export const pipeProfile = (u: number, v: number, r: number): Step[] =>
  Array.from({ length: 7 }, (_, i) => {
    const a = Math.PI - (i / 6) * Math.PI;
    return { u: u + Math.cos(a) * r, v: v + Math.sin(a) * r };
  });
