import { SCAN_COLORS, type ScanColor } from './chipScan.ts';

/**
 * Where are the stacks, and what colour are they? Answered on the phone itself.
 *
 * A small neural network (277,000 numbers, about 25 milliseconds a picture) that has
 * looked at a few hundred thousand made-up tables: stacks of every height and colour,
 * under every lamp, with cards, glasses, hands and heaps of loose chips around them.
 * It needs no connection and nobody's account. What it was taught on, and how well it does
 * on real photos, is in docs/superpowers/specs/2026-12-25-phone-counts-alone.md.
 *
 * It only points. Counting is a measurement and stays with lib/seamEye.
 *
 * The network itself is `src/eye/finder.wasm` (its source is beside it), the numbers it has
 * learned are `src/eye/finder.bin`. This file feeds it and reads what comes out; no canvas
 * and no network here, so it runs in a worker, on a page and in a test.
 */

/** the colours in the order the network knows them */
export const FINDER_COLORS: readonly ScanColor[] = [
  'white', 'red', 'cyan', 'blue', 'green', 'orange', 'yellow', 'brown', 'purple', 'pink', 'grey', 'black',
];
void (SCAN_COLORS satisfies Record<(typeof FINDER_COLORS)[number], string>);

/** one stack, in pixels of the picture that was looked at */
export interface Sight {
  /** the front edge of the top chip, in the middle */
  top: [number, number];
  /** where the stack meets the table, in front */
  bottom: [number, number];
  width: number;
  /** about how many chips; not a count */
  guess: number;
  /** how sure it is that this is a stack at all */
  p: number;
}

/** what the network says about every spot of 4 × 4 pixels */
export interface Sights {
  /** 32 numbers per spot: see `at` */
  map: Float32Array;
  /** spots across and down */
  w: number;
  h: number;
}
const DEPTH = 32;
export const CELL = 4;
/** offsets in the 32: three "is it here" maps, ten measurements, fourteen kinds of thing */
const REG = 3;
const KIND = 13;

export interface Finder {
  /** RGBA; both sides have to be multiples of 32 */
  look: (rgba: ArrayLike<number>, w: number, h: number) => Sights;
}

interface Engine {
  memory: WebAssembly.Memory;
  __heap_base: WebAssembly.Global;
  find: (weights: number, rgb: number, h: number, w: number, room: number) => number;
}

/** Half-precision numbers, as they are stored, to ordinary ones. */
export function unhalf(half: Uint16Array, out: Float32Array) {
  const bits = new Uint32Array(out.buffer, out.byteOffset, out.length);
  for (let i = 0; i < half.length; i++) {
    const v = half[i];
    const e = (v >> 10) & 31;
    const m = v & 1023;
    if (e) bits[i] = ((v & 0x8000) << 16) | ((e + 112) << 23) | (m << 13);
    else out[i] = (v & 0x8000 ? -1 : 1) * m * 2 ** -24;
  }
}

export async function loadFinder(wasm: BufferSource, weights: ArrayBuffer): Promise<Finder> {
  const { instance } = await WebAssembly.instantiate(wasm);
  const e = instance.exports as unknown as Engine;
  const count = weights.byteLength / 2;
  const base = (Number(e.__heap_base.value) + 63) & ~63;
  const picture = (base + count * 4 + 63) & ~63;
  const room = (bytes: number) => {
    const missing = bytes - e.memory.buffer.byteLength;
    if (missing > 0) e.memory.grow(Math.ceil(missing / 65536));
  };
  room(picture);
  unhalf(new Uint16Array(weights), new Float32Array(e.memory.buffer, base, count));
  return {
    look(rgba, w, h) {
      const n = w * h;
      const work = (picture + n * 12 + 63) & ~63;
      room(work + n * 26 * 4);
      const rgb = new Float32Array(e.memory.buffer, picture, n * 3);
      for (let i = 0, p = 0; i < n; i++, p += 4) {
        rgb[i * 3] = rgba[p] / 127.5 - 1;
        rgb[i * 3 + 1] = rgba[p + 1] / 127.5 - 1;
        rgb[i * 3 + 2] = rgba[p + 2] / 127.5 - 1;
      }
      const out = e.find(base, picture, h, w, work);
      // a copy: the next picture will be worked out in the same place
      return { map: new Float32Array(e.memory.buffer, out, (n / 16) * DEPTH).slice(), w: w / CELL, h: h / CELL };
    },
  };
}

const chance = (x: number) => 1 / (1 + Math.exp(-x));

/** The stacks in what the network said, the surest first. */
export function readSights({ map, w, h }: Sights, least = 0.3): Sight[] {
  const at = (x: number, y: number, k: number) => map[(y * w + x) * DEPTH + k];
  const found: Sight[] = [];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const c = at(x, y, 0);
      const p = chance(c);
      if (p < least) continue;
      let peak = true;
      for (let j = Math.max(0, y - 1); peak && j <= Math.min(h - 1, y + 1); j++) {
        for (let i = Math.max(0, x - 1); i <= Math.min(w - 1, x + 1); i++) if (at(i, j, 0) > c) { peak = false; break; }
      }
      if (!peak) continue;
      const px = x * CELL + 2;
      const py = y * CELL + 2;
      const width = 32 * Math.exp(Math.min(2, Math.max(-2, at(x, y, REG + 4))));
      /* The middle of a stack knows roughly where its two ends are; the ends themselves
         know it exactly. So go there and ask again. */
      const end = (dx: number, dy: number, kind: 1 | 2): [number, number] => {
        const ex = px + dx * 16;
        const ey = py + dy * 16;
        const u = ex / CELL - 0.5;
        const v = ey / CELL - 0.5;
        const r = Math.max(1, Math.round((width / CELL) * 0.16));
        let most = 0.12;
        let spot: [number, number] = [ex, ey];
        const cx = Math.round(u);
        const cy = Math.round(v);
        for (let j = Math.max(0, cy - r); j <= Math.min(h - 1, cy + r); j++) {
          for (let i = Math.max(0, cx - r); i <= Math.min(w - 1, cx + r); i++) {
            const s = chance(at(i, j, kind)) * Math.exp(-((i - u) ** 2 + (j - v) ** 2) / (2 * (r * 0.8) ** 2));
            if (s > most) {
              most = s;
              const o = REG + (kind === 1 ? 5 : 7);
              spot = [(i + 0.5 + at(i, j, o)) * CELL, (j + 0.5 + at(i, j, o + 1)) * CELL];
            }
          }
        }
        return spot;
      };
      found.push({
        top: end(at(x, y, REG), at(x, y, REG + 1), 1),
        bottom: end(at(x, y, REG + 2), at(x, y, REG + 3), 2),
        width,
        guess: Math.exp(at(x, y, REG + 9)),
        p,
      });
    }
  }
  found.sort((a, b) => b.p - a.p);
  const keep: Sight[] = [];
  for (const s of found) {
    const [mx, my] = [(s.top[0] + s.bottom[0]) / 2, (s.top[1] + s.bottom[1]) / 2];
    if (keep.every((o) => Math.hypot(mx - (o.top[0] + o.bottom[0]) / 2, my - (o.top[1] + o.bottom[1]) / 2) > 0.45 * Math.min(s.width, o.width))) keep.push(s);
  }
  return keep;
}

/**
 * What colour is the edge of the chips between `from` and `to` (0 = top of the stack, 1 = the
 * table)? One number per colour of FINDER_COLORS, the logarithm of how likely it is.
 */
export function tintOf({ map, w, h }: Sights, s: Sight, from: number, to: number): Float64Array {
  const out = new Float64Array(FINDER_COLORS.length);
  const dx = s.bottom[0] - s.top[0];
  const dy = s.bottom[1] - s.top[1];
  const steps = Math.max(1, Math.round((Math.hypot(dx, dy) * (to - from)) / 3));
  let n = 0;
  for (let i = 0; i < steps; i++) {
    const v = from + ((i + 0.5) / steps) * (to - from);
    for (const q of [-0.25, 0, 0.25]) {
      const x = Math.floor((s.top[0] + dx * v + q * s.width) / CELL);
      const y = Math.floor((s.top[1] + dy * v) / CELL);
      if (x < 0 || y < 0 || x >= w || y >= h) continue;
      const o = (y * w + x) * DEPTH + KIND;
      let most = -Infinity;
      for (let k = 0; k < 14; k++) most = Math.max(most, map[o + k]);
      let sum = 0;
      for (let k = 0; k < 14; k++) sum += Math.exp(map[o + k] - most);
      for (let k = 0; k < out.length; k++) out[k] += Math.log(Math.exp(map[o + 1 + k] - most) / sum + 0.01);
      n++;
    }
  }
  if (n) for (let k = 0; k < out.length; k++) out[k] /= n;
  return out;
}

/** the height of a chip from the side, in stack widths */
const CHIP = 0.082;
/** how sure the map has to be that there is a chip edge right above a stack: 8 of 2,395
    stacks in the test pictures, and it was the forgotten top chip every time */
const FORGOTTEN = 0.78;
/**
 * A single chip of another colour on top is sometimes taken for something that lies behind the
 * stack. The map knows better: where the top face or the table should be, it shows one more
 * chip edge. Then the stack begins there.
 */
export function withTop({ map, w, h }: Sights, s: Sight): Sight {
  let out = s;
  for (let more = 0; more < 3; more++) {
    const dx = out.bottom[0] - out.top[0];
    const dy = out.bottom[1] - out.top[1];
    const long = Math.hypot(dx, dy);
    // a lone chip has no direction to speak of
    const [ux, uy] = dy > 0.7 * long && long > 2 * CHIP * out.width ? [dx / long, dy / long] : [0, 1];
    const chip = CHIP * out.width;
    let edge = 0;
    let n = 0;
    for (const v of [0.8, 0.55, 0.3]) {
      for (const q of [-0.3, -0.15, 0, 0.15, 0.3]) {
        const x = Math.floor((out.top[0] - ux * v * chip + q * out.width) / CELL);
        const y = Math.floor((out.top[1] - uy * v * chip) / CELL);
        if (x < 0 || y < 0 || x >= w || y >= h) continue;
        const o = (y * w + x) * DEPTH + KIND;
        let most = -Infinity;
        for (let k = 0; k < 14; k++) most = Math.max(most, map[o + k]);
        let sum = 0;
        for (let k = 0; k < 14; k++) sum += Math.exp(map[o + k] - most);
        edge += 1 - (Math.exp(map[o] - most) + Math.exp(map[o + 13] - most)) / sum;
        n++;
      }
    }
    if (n < 10 || edge / n < FORGOTTEN) break;
    out = { ...out, top: [out.top[0] - ux * chip, out.top[1] - uy * chip], guess: out.guess + 1 };
  }
  return out;
}

/** Somebody's back row stands this far behind the front one at most, in chip widths: 10 cm.
    The pot is further away, and the stacks on the other side of the table certainly are. */
const ROWS = 2.6;
/**
 * How the table lies in the picture: which way is down (a phone is never held quite straight),
 * and how high up a stack can stand that still belongs to the ones in front.
 */
export function ground(stacks: Sight[], angle: number): { depth: (p: [number, number]) => number; least: number } {
  let dx = 0;
  let dy = 0;
  let wide = 0;
  for (const s of stacks) {
    dx += s.bottom[0] - s.top[0];
    dy += s.bottom[1] - s.top[1];
    wide = Math.max(wide, s.width);
  }
  const long = Math.hypot(dx, dy);
  // a few flat piles have no direction to speak of
  const [ux, uy] = long > wide && dy > 0.7 * long ? [dx / long, dy / long] : [0, 1];
  const depth = (p: [number, number]) => p[0] * ux + p[1] * uy;
  const room = ROWS * Math.sin((angle * Math.PI) / 180) + 0.15;
  // the row that holds the most: a single heap in front or behind does not decide it
  let least = -Infinity;
  let most = 0;
  for (const front of stacks) {
    const at = depth(front.bottom);
    const from = at - room * front.width;
    const held = stacks.reduce((sum, s) => sum + (depth(s.bottom) <= at + 1 && depth(s.bottom) >= from ? s.width : 0), 0);
    if (held > most * 1.05 || (held > most * 0.95 && from > least)) {
      most = Math.max(most, held);
      least = from;
    }
  }
  return { depth, least };
}

/**
 * Chips in the picture that belong to none of these stacks: a stack behind another one,
 * one that is cut off by the edge, a heap beside them. In stack widths squared; a chip that
 * stands on its own is about a twelfth of that from the side. Without this a player whose
 * back row is hidden would be counted short, and nobody would know.
 *
 * Patch by patch, with the upper left corner of every cell (`CELL` pixels wide): a tube of
 * blue plastic looks much like chips too, and its colour is what gives it away.
 */
export function strayChips({ map, w, h }: Sights, stacks: Sight[], angle = 45): { area: number; cells: [number, number][] }[] {
  if (!stacks.length) return [];
  const wide = stacks.map((s) => s.width).sort((a, b) => a - b)[stacks.length >> 1];
  /** how far up a stack's own top face can reach when it is seen from this angle */
  const lid = Math.min(0.85, Math.sin((angle * Math.PI) / 180) + 0.16);
  const { depth, least } = ground(stacks, angle);
  const loose = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * DEPTH + KIND;
      let most = -Infinity;
      for (let k = 0; k < 14; k++) most = Math.max(most, map[o + k]);
      let sum = 0;
      for (let k = 0; k < 14; k++) sum += Math.exp(map[o + k] - most);
      if (Math.exp(map[o] - most) / sum > 0.3) continue; // probably not a chip
      const px = x * CELL + 2;
      const py = y * CELL + 2;
      const face = Math.exp(map[o + 13] - most) / sum;
      const edge = 1 - face - Math.exp(map[o] - most) / sum;
      const mine = stacks.some((s) => {
        const tall = Math.max(1, s.bottom[1] - s.top[1]);
        const v = Math.min(1, Math.max(0, (py - s.top[1]) / tall));
        const cx = s.top[0] + (s.bottom[0] - s.top[0]) * v;
        /* The top face lies above the front edge, higher the steeper one looks down. What is
           further up than that, or is the edge of chips and not a face, is a stack behind it. */
        const above = (s.top[1] - py) / s.width;
        return Math.abs(px - cx) < 0.57 * s.width && py < s.bottom[1] + 0.12 * s.width && above < (edge > face ? 2.5 * CHIP : lid);
      });
      if (!mine) loose[y * w + x] = 1;
    }
  }
  /* Patch by patch: what does not come down to where a back row could stand is the pot in the
     middle of the table, or belongs to somebody on the other side. */
  const found: { area: number; cells: [number, number][] }[] = [];
  for (let i = 0; i < loose.length; i++) {
    if (!loose[i]) continue;
    const patch = [i];
    loose[i] = 0;
    let low = -Infinity;
    for (let k = 0; k < patch.length; k++) {
      const at = patch[k];
      const x = at % w;
      low = Math.max(low, depth([x * CELL + 2, Math.floor(at / w) * CELL + 4]));
      for (const next of [x ? at - 1 : -1, x < w - 1 ? at + 1 : -1, at - w, at + w]) {
        if (loose[next]) {
          loose[next] = 0;
          patch.push(next);
        }
      }
    }
    if (low < least) continue;
    found.push({ area: (patch.length * CELL * CELL) / (wide * wide), cells: patch.map((at) => [(at % w) * CELL, Math.floor(at / w) * CELL]) });
  }
  return found;
}
