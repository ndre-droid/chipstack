/**
 * How a ceramic chip moves: thrown, bouncing, and coming to rest.
 *
 * No physics engine: a chip that is on its way to a pile has to END on that pile, exactly,
 * every time. So the whole way is one function of time. It is still the real thing: a
 * parabola under one gravity, a bounce with the restitution the drop on the Plan tab uses
 * (lib/stackDrop), and then the wobble of a disc settling on its rim, which gets flatter and
 * FASTER at the same time (Euler's disc). That last bit is what the ear and the eye know
 * from a real table, and what makes the picture read as ceramic and not as plastic.
 *
 * Pure: chipMotion.test.ts.
 */
export interface Pose {
  x: number;
  y: number;
  z: number;
  /** turned about its own axis */
  yaw: number;
  /** how far it leans (radians), and which way */
  lean: number;
  dir: number;
  scale: number;
}

export const pose = (x = 0, y = 0, z = 0, yaw = 0): Pose => ({ x, y, z, yaw, lean: 0, dir: 0, scale: 1 });

/** speed left after a bounce, ceramic on ceramic */
export const RESTITUTION = 0.28;

export interface Throw {
  from: Pose;
  to: Pose;
  /** how far above the straight line the top of the arc is */
  up: number;
  /** seconds in the air */
  air: number;
  /** turns about its own axis on the way, radians */
  spin: number;
  /** which way it leans while flying */
  dir: number;
}

const WOBBLE_S = 0.42;
/** how far it still leans when it touches down */
const TOUCH_LEAN = 0.17;

/** A throw as anybody would make it: further means higher and a little longer. */
export function throwTo(from: Pose, to: Pose, seed: number): Throw {
  const d = Math.hypot(to.x - from.x, to.z - from.z);
  const r = frac(Math.sin(seed * 12.9898) * 43758.5453);
  return {
    from,
    to,
    up: 1.6 + d * 0.2 + r * 0.7,
    air: Math.min(0.62, 0.3 + d * 0.0125 + r * 0.05),
    spin: (r - 0.5) * 5,
    dir: Math.atan2(to.z - from.z, to.x - from.x) + (r - 0.5) * 0.9,
  };
}

const frac = (v: number) => v - Math.floor(v);

/** When it first touches down, seconds after it left. */
export const landsAfter = (t: Throw) => t.air;
/** When it lies still. */
export const restsAfter = (t: Throw) => t.air + WOBBLE_S;

/** Where it is `s` seconds after it left, written into `out`. True once it lies still. */
export function throwPose(t: Throw, s: number, out: Pose): boolean {
  const { from, to } = t;
  if (s >= t.air + WOBBLE_S) {
    Object.assign(out, to);
    return true;
  }
  if (s < t.air) {
    const k = Math.max(0, s / t.air);
    out.x = from.x + (to.x - from.x) * k;
    out.z = from.z + (to.z - from.z) * k;
    out.y = from.y + (to.y - from.y) * k + 4 * t.up * k * (1 - k);
    out.yaw = from.yaw + (to.yaw + t.spin - from.yaw) * k;
    out.lean = from.lean * (1 - k) + 0.42 * Math.sin(Math.PI * k) ** 1.5 + TOUCH_LEAN * k * k;
    out.dir = t.dir;
    out.scale = from.scale + (to.scale - from.scale) * Math.min(1, k * 3);
    return false;
  }
  const u = s - t.air;
  /* It came down from the top of the arc under this gravity, and leaves the pile again with
     a share of the speed. */
  const g = (8 * t.up) / (t.air * t.air);
  const fall = Math.max(0.05, to.y < from.y ? t.up + (from.y - to.y) / 2 : t.up);
  let hop = 2 * RESTITUTION * Math.sqrt((2 * fall) / g);
  let v = (g * hop) / 2;
  let at = u;
  let y = 0;
  for (let i = 0; i < 3; i++) {
    if (at < hop) {
      y = v * at - (g * at * at) / 2;
      break;
    }
    at -= hop;
    hop *= RESTITUTION;
    v *= RESTITUTION;
  }
  const x = Math.min(1, u / WOBBLE_S);
  const flat = 1 - x;
  const lean = TOUCH_LEAN * flat ** 0.7;
  out.x = to.x;
  out.z = to.z;
  // a disc on its rim: the middle is lifted by the sine of the lean
  out.y = to.y + Math.max(0, y) + Math.sin(lean) * 0.6;
  out.yaw = to.yaw + t.spin * flat * flat;
  out.lean = lean;
  // rolls round its rim, and the flatter it gets the faster it goes
  out.dir = t.dir + (26 * WOBBLE_S * (1 - flat ** 0.7)) / 0.7;
  out.scale = to.scale;
  return false;
}

/** From here to there without being thrown: chips pushed together on the felt. */
export function slidePose(from: Pose, to: Pose, k: number, out: Pose): boolean {
  if (k >= 1) {
    Object.assign(out, to);
    return true;
  }
  const e = 1 - (1 - Math.max(0, k)) ** 3;
  out.x = from.x + (to.x - from.x) * e;
  out.z = from.z + (to.z - from.z) * e;
  out.y = from.y + (to.y - from.y) * e + Math.sin(Math.PI * e) * Math.min(0.5, 0.12 * Math.hypot(to.x - from.x, to.z - from.z));
  out.yaw = from.yaw + (to.yaw - from.yaw) * e;
  out.lean = from.lean * (1 - e);
  out.dir = from.dir;
  out.scale = from.scale + (to.scale - from.scale) * e;
  return false;
}

/** One step of a spring that never swings past: what hangs on a finger. `v` is kept by the
 *  caller; `rate` is how stiff (1/s). Good for any length of a frame. */
export function follow(value: number, v: number, goal: number, rate: number, dt: number): [number, number] {
  const x = value - goal;
  const j = v + rate * x;
  const e = Math.exp(-rate * dt);
  return [goal + (x + j * dt) * e, (v - rate * j * dt) * e];
}
