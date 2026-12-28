import type { ScanChip, ScanColor } from './chipScan.ts';

/**
 * Which chips are these?
 *
 * A colour in a picture says little on its own: under a warm lamp a red chip is brown, a
 * white one yellow, and an orange one that is too bright is yellow as well. People do not
 * notice, because they see the other chips beside it. So does this: it tries out every lamp
 * there could be, and under the right one ALL chips in the picture are chips of the set at
 * the same time. What sets red apart from orange is the difference between the two, and that
 * stays the same whatever light they are in.
 *
 * A lamp here is everything between a chip and the numbers of its pixels: the colour of the
 * light and what the phone takes back of it (two numbers), haze, how strongly the phone
 * colours its pictures, and at which brightness a channel is full.
 *
 * The colour of every chip is measured in full detail (`paint` in lib/seamEye). Before that,
 * the network that finds the stacks named the colours, on a picture in which a chip is six
 * pixels high: a single green chip between two orange ones ran together into a yellow one, and
 * 25 cents became 10 euros. Now it is only heard as a second witness (`votes`), where several
 * chips of one colour lie on each other. It has seen white chips in yellow light before, and
 * where there is nothing else in the picture to compare them with, that is worth something.
 *
 * Pure: numbers in, names out. What was tested is in docs/superpowers/specs/2026-12-28-mixed-stacks.md.
 */

/** a chip of the set, as it would look in neutral light */
export interface Swatch {
  color: ScanColor;
  /** how much red, green and blue its edge throws back; only the relation matters */
  ref: readonly number[];
  /** how far a chip of this colour may be off that (`SEEN`, `MAKER`, `DRAWN`) */
  off: number;
  /** how likely this colour is to be on the table at all */
  odds: number;
}
/** a chip whose colour is known, and what it looks like tonight */
export interface Known {
  color: ScanColor;
  /** red, green and blue of its edge in the picture, 0–255 */
  paint: number[];
  /** how certain that is; 1 if somebody has said so, or the money */
  p?: number;
}
/** a stack as it was seen: every chip from top to bottom */
export interface Edges {
  /** red, green and blue of its edge in the picture, 0–255 */
  paint: number[][];
  /** What the network takes it for: how likely each chip of the set is (natural logarithm, in the
      order of the set). It sees the whole picture, but chips only six pixels high. */
  votes?: number[][];
}
/** one way to read the chips of a stack, from top to bottom */
export interface Line {
  colors: ScanColor[];
  p: number;
}
export interface Named {
  /** best first; what is missing to 1 is anybody's guess */
  lines: Line[];
  /** how sure every single chip of the first line is */
  each: number[];
  /** ... and what it would be instead */
  instead: (ScanColor | null)[];
}

/* ---------------------------------------------------------------- the set -- */

const linear = (hex: string): number[] => {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  const n = m ? parseInt(m[1], 16) : 0x808080;
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const c = v / 255;
    return 1.75 * (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  });
};
/** How well the colour of a chip is known, as the spread of its shares of red and green: it was
    measured on real ones, two of which are not quite alike either; it is taken off the maker's
    photographs; or there is only the colour the app draws it in, which was chosen to look good
    on a screen. */
const SEEN = 0.016;
const MAKER = 0.028;
const DRAWN = 0.05;
/**
 * The edges of the SLOWPLAY Nash chips, by the colour the app draws them in: red, orange, green
 * and black off three photos of the real ones (28.12.2026, 69 chips), the others off the
 * maker's photographs. The maker's colours alone read all 69 right as well.
 */
const EDGES: Record<string, { ref: readonly number[]; off: number }> = {
  ECE4D0: { ref: [1.63, 1.6, 1.55], off: MAKER },
  C0392B: { ref: [1.393, 0.064, 0.093], off: SEEN },
  '31B6C9': { ref: [0.156, 0.704, 0.82], off: MAKER },
  '2E9E52': { ref: [0.131, 0.763, 0.286], off: SEEN },
  E0782B: { ref: [1.83, 0.385, 0.124], off: SEEN },
  '0C0C10': { ref: [0.018, 0.028, 0.068], off: SEEN },
  '7A3D9C': { ref: [0.214, 0.058, 0.175], off: MAKER },
  E4B41F: { ref: [1.43, 1.04, 0.487], off: MAKER },
  '9A5228': { ref: [0.849, 0.144, 0.123], off: MAKER },
};
/** The chips of the set as the lamps see them. */
export const swatchesOf = (chips: ScanChip[]): Swatch[] =>
  chips.map((c) => ({ color: c.color, ...(EDGES[c.hex.replace('#', '').toUpperCase()] ?? { ref: linear(c.hex), off: DRAWN }), odds: c.odds ?? 1 }));

/* -------------------------------------------------------------- the lamps -- */

const range = (from: number, to: number, step: number) => Array.from({ length: Math.round((to - from) / step) + 1 }, (_, i) => from + i * step);
/** more or less red, and more or less blue, than in neutral light: natural logarithms */
const REDS = range(-1.26, 1.62, 0.135);
const BLUES = range(-2.24, 1.06, 0.15);
/** Haze, and light that falls into the lens: it lies over everything, and over a stack in the
    shadow more than over one in the light. In units of what a chip that is all white throws back. */
const VEILS = [0.015, 0.09, 0.35];
/** how strongly the phone colours its pictures */
const VIVID = [0.9, 1.15, 1.45];
const EACH = VEILS.length * VIVID.length;
/** the ones that are tried first */
const ROUGH = [1, 4, 7];
/** bends the bright and the dark end, as every phone does */
const CONTRAST = 0.25;
const tone = (x: number) => {
  const q = Math.min(1, x);
  return q * (1 - CONTRAST) + (3 - 2 * q) * q * q * CONTRAST;
};
/** Most lamps in a home are warmer than daylight, and a phone takes back a part of that. Green
    or pink light is rare. The second, wider hill is for coloured lamps and coloured cloths. */
const PRIOR = { warm: 0.45, spread: 0.55, tint: 0.22, tail: 0.15, wide: 1.1, odd: 0.5, least: -6 };

/** levels of brightness the table is made for: log of the three channels together */
const DARK = 3.4;
const LEVELS = 14;
const LEVEL = (6.61 - DARK) / (LEVELS - 1); // a little below white: from there on everything looks the same
const BRIGHT = range(-4, 2.6, 0.22);

interface Lamps {
  colours: number;
  /** groups of lamps of one colour of light: position on the grid, prior */
  groups: { i: number; j: number; red: number; blue: number; prior: number }[];
  /** [lamp][chip][level] → share of red, share of green, how bright the light must be for it */
  table: Float32Array;
}
let made: { key: string; lamps: Lamps } | null = null;

/** Get the lamps ready while there is time: on a phone the first picture would wait for them. */
export const readyLight = (chips: ScanChip[]) => { lampsFor(swatchesOf(chips)); };
/** What every chip of the set looks like under every lamp. Takes a moment, once. */
function lampsFor(set: Swatch[]): Lamps {
  const key = set.map((s) => s.ref.join()).join('|');
  if (made?.key === key) return made.lamps;
  const groups: Lamps['groups'] = [];
  REDS.forEach((red, i) => BLUES.forEach((blue, j) => {
    const warm = (red - blue) / Math.SQRT2 - PRIOR.warm;
    const tint = (red + blue) / Math.SQRT2;
    const hill = (a: number, b: number) => Math.exp(-((warm / a) ** 2 + (tint / b) ** 2) / 2) / (a * b);
    const prior = Math.log((1 - PRIOR.tail) * hill(PRIOR.spread, PRIOR.tint) + PRIOR.tail * hill(PRIOR.wide, PRIOR.odd));
    if (prior > PRIOR.least) groups.push({ i, j, red, blue, prior });
  }));
  const K = set.length;
  const table = new Float32Array(groups.length * EACH * K * LEVELS * 3);
  const seen = BRIGHT.map(() => [0, 0, 0]);
  let o = 0;
  for (const { red, blue } of groups) {
    const gain = [Math.exp(red), 1, Math.exp(blue)];
    for (const veil of VEILS) {
      for (const vivid of VIVID) {
        for (const { ref } of set) {
          const y = gain.map((g, c) => (g * (ref[c] + 0.01) + veil) ** (1 / 2.2));
          const grey = 0.299 * y[0] + 0.587 * y[1] + 0.114 * y[2];
          const z = y.map((v) => Math.max(0.02 * grey, grey + (v - grey) * vivid));
          BRIGHT.forEach((b, q) => {
            const f = Math.exp(b);
            const rgb = z.map((v) => tone(f * v));
            const sum = rgb[0] + rgb[1] + rgb[2];
            seen[q] = [Math.log(sum * 255), rgb[0] / sum, rgb[1] / sum];
          });
          // the same, by how bright the chip is in the picture
          for (let l = 0, q = 0; l < LEVELS; l++) {
            const want = DARK + l * LEVEL;
            while (q < BRIGHT.length - 2 && seen[q + 1][0] < want) q++;
            const [a, b] = [seen[q], seen[q + 1]];
            const t = Math.min(1, Math.max(0, (want - a[0]) / Math.max(1e-6, b[0] - a[0])));
            table[o++] = a[1] + (b[1] - a[1]) * t;
            table[o++] = a[2] + (b[2] - a[2]) * t;
            table[o++] = BRIGHT[q] + (BRIGHT[q + 1] - BRIGHT[q]) * t;
          }
        }
      }
    }
  }
  const lamps = { colours: K, groups, table };
  made = { key, lamps };
  return lamps;
}

/* -------------------------------------------------------------- the light -- */

/** In the dark there is noise as well (levels of brightness). */
const NOISE = 3.2;
/** the same for a chip somebody has named: it may have stood in another corner of the table */
const TOLD = 0.022;
/** How far a chip may be off its brightness: it can stand in a shadow, so this is a wide one. */
const SHADE = 0.25;
/** How bright the light is in a picture as a phone exposes it (natural logarithm, white chips
    are full at about 0): a grey chip is a white one in the dark sooner than a black one in the sun. */
const USUAL = -0.9;
const ABOUT = 0.7;
/** a chip that is none of the set, or one that was measured where there is none */
const STRANGE = 1e-5;
/** chips in one picture make the same mistakes: thirty of them prove a lamp like twelve */
const WITNESSES = 12;
/** ... and what was seen in other pictures of the evening, all together */
const BEFORE = 6;
/** lamps that are this much less likely (natural logarithm) are forgotten */
const FORGET = 8;
/** What the network's word is worth beside the colour itself. Of three chips of one colour in a
    row or more it gets four out of five right, whatever the lamp does; of a single chip between
    two others it sees little more than a blur. */
const WORD = 0.4;
const PAIR = 0.5;
const LONE = 0.15;

interface Chip {
  r: number;
  g: number;
  /** level of brightness in the table, whole and rest */
  l: number;
  f: number;
  /** the spread of its colour that comes from the noise alone, squared */
  noise: number;
  /** what the network says about it, for each chip of the set (sum), and how much of that there is */
  votes?: Float64Array;
  heard: number;
}
function chipOf(paint: number[]): Chip {
  const sum = Math.max(6, paint[0] + paint[1] + paint[2]);
  const at = Math.min(LEVELS - 1.001, Math.max(0, (Math.log(sum) - DARK) / LEVEL));
  return { r: paint[0] / sum, g: paint[1] / sum, l: Math.floor(at), f: at - Math.floor(at), noise: (NOISE / sum) ** 2, heard: 0 };
}
/** how far apart two colours are */
const apart = (a: Chip, b: Chip) => Math.sqrt(((a.r - b.r) ** 2 + (a.g - b.g) ** 2 + (a.r - b.r + a.g - b.g) ** 2) / 2);
/** 1 / (2 σ²) for a chip whose colour is known this well */
const tight = (c: Chip, off = SEEN) => 1 / (2 * (off ** 2 + c.noise));
/** Every chip of a stack, with the network's opinion as far as it can be relied on. */
function chipsOf({ paint, votes }: Edges): Chip[] {
  const chips = paint.map((p) => chipOf(p));
  if (!votes) return chips;
  const alike = (a: Chip, b: Chip) => apart(a, b) < 1.4 * SAME_KIND && Math.abs(a.l + a.f - b.l - b.f) * LEVEL < 0.5;
  for (let i = 0, j = 0; i < chips.length; i = j) {
    for (j = i + 1; j < chips.length && alike(chips[j - 1], chips[j]);) j++;
    const heard = j - i > 2 ? 1 : j - i > 1 ? PAIR : LONE;
    for (let k = i; k < j; k++) Object.assign(chips[k], { heard, votes: Float64Array.from(votes[k] ?? [], (v) => v * heard) });
  }
  return chips;
}
/** All of these together. */
function hear(all: Chip[]): Pick<Chip, 'votes' | 'heard'> {
  const those = all.filter((c) => c.votes);
  if (!those.length) return { heard: 0 };
  return { heard: those.reduce((s, c) => s + c.heard, 0), votes: those[0].votes!.map((_, k) => those.reduce((s, c) => s + (c.votes![k] ?? 0), 0)) };
}
const word = (c: Chip, k: number) => (c.votes && c.heard ? Math.exp((WORD * Math.min(1, c.heard / 2) * c.votes[k]) / c.heard) : 1);
const shade = (d: number) => {
  const q = 1 / (1 + ((d / SHADE) ** 2) / 4);
  return q * q * Math.sqrt(q);
};
/** its logarithm, looked up: it is asked for a hundred thousand times */
const DIM = Float64Array.from({ length: 1025 }, (_, i) => Math.log(shade(i / 128)));
const dimmed = (d: number) => DIM[Math.min(1024, Math.round(Math.abs(d) * 128))];

export interface Light {
  /** what these chips are, held against everything else that was in the picture */
  name: (stack: Edges) => Named;
  /** Could this be chips of the set, even if they are too small to be told apart? A blur of
      several chips lies between their colours; a tube of blue plastic does not. */
  could: (paint: number[]) => boolean;
  /** the likeliest colour of the light: more red, more blue than neutral */
  lamp: { red: number; blue: number };
}

/**
 * Work out the light from all chips in one picture. `known` are chips of the same evening whose
 * colour is certain; they pin the light down where the picture itself leaves it open.
 */
export function readLight(stacks: Edges[], set: Swatch[], known: Known[] = []): Light {
  const K = set.length;
  if (!K) return { name: ({ paint }) => ({ lines: [], each: paint.map(() => 0), instead: paint.map(() => null) }), could: () => true, lamp: { red: 0, blue: 0 } };
  const { groups, table } = lampsFor(set);
  const lean = set.map((s) => Math.max(1e-3, s.odds));
  const all = lean.reduce((a, b) => a + b, 0);
  for (let k = 0; k < K; k++) lean[k] /= all;
  const size = K * LEVELS * 3;

  // chips that look the same are counted once, with their number: that is what makes it quick
  const chips: (Chip & { n: number; s: number })[] = [];
  for (const chip of stacks.flatMap(chipsOf)) {
    const c = { ...chip, n: 1, s: chip.l + chip.f };
    const same = chips.find((o) => ((o.r - c.r) ** 2 + (o.g - c.g) ** 2) * tight(c) < 0.06 && Math.abs(o.s - c.s) < 0.33);
    if (!same) {
      chips.push(c);
      continue;
    }
    same.n++;
    Object.assign(same, hear([same, c]));
    same.r += (c.r - same.r) / same.n;
    same.g += (c.g - same.g) / same.n;
    same.s += (c.s - same.s) / same.n;
    same.l = Math.min(LEVELS - 2, Math.floor(same.s));
    same.f = same.s - same.l;
  }
  const M = chips.length;
  const calm = Math.min(1, WITNESSES / Math.max(1, chips.reduce((s, c) => s + c.n, 0)));
  const told = known.map((k) => ({ ...chipOf(k.paint), k: set.findIndex((s) => s.color === k.color), p: k.p ?? 1 })).filter((t) => t.k >= 0);
  const much = Math.min(1, BEFORE / Math.max(1, told.length));

  /** How far a chip is from looking like number k: 1 is no distance at all. What speaks for it is
      this to the power of -4: a bell with long tails, so that when no lamp fits quite right,
      the nearest one still wins. */
  const unlike = (c: Chip, at: number, sharp: number) => {
    const dr = c.r - (table[at] * (1 - c.f) + table[at + 3] * c.f);
    const dg = c.g - (table[at + 1] * (1 - c.f) + table[at + 4] * c.f);
    return 1 + ((dr * dr + dg * dg + (dr + dg) ** 2) * sharp) / 4;
  };
  /** What spoke for it before anybody looked at its colour: how many of them there should be, and
      the word of the network. And the less is known about a colour, the less it proves that
      something looks like it. */
  const before = (c: Chip, k: number) => (lean[k] * word(c, k) * tight(c, set[k].off)) / tight(c);
  const bright = (c: Chip, at: number) => table[at + 2] * (1 - c.f) + table[at + 5] * c.f;

  /* Three kinds of evidence, and they do not count alike. That a chip looks right is seen on
     every one of them. What spoke for its colour before is said once for all chips of a kind,
     or ten orange chips would make a lamp ten times as unlikely as one. */
  const kin = chips.map((c) => chips.reduce((n, o) => n + (apart(c, o) < 1.4 * SAME_KIND ? o.n : 0), 0));
  const sharp = new Float64Array(M * K);
  const first = new Float64Array(M * K);
  chips.forEach((c, i) => set.forEach((s, k) => {
    sharp[i * K + k] = tight(c, s.off);
    first[i * K + k] = (c.n / kin[i]) * Math.log(before(c, k));
  }));
  const none = chips.map((c) => calm * c.n * Math.log(STRANGE));
  const speaks = new Float64Array(M * K);
  const lift = new Float64Array(M * K);
  const expo = new Float64Array(groups.length * EACH);
  const score = new Float64Array(groups.length * EACH).fill(-Infinity);
  let best = -Infinity;
  const weigh = (g: number, q: number) => {
    const lamp = g * EACH + q;
    const base = lamp * size;
    let most = groups[g].prior;
    for (const t of told) most += much * Math.log(t.p * unlike(t, base + (t.k * LEVELS + t.l) * 3, tight(t, Math.max(TOLD, set[t.k].off))) ** -4 + 0.02);
    let reach = 0;
    for (let i = 0; i < M; i++) {
      const c = chips[i];
      let top = none[i];
      let at = -1;
      for (let k = 0; k < K; k++) {
        const o = base + (k * LEVELS + c.l) * 3;
        const far = unlike(c, o, sharp[i * K + k]);
        const v = far > 18 ? -Infinity : -4 * calm * c.n * Math.log(far) + first[i * K + k];
        speaks[i * K + k] = v;
        if (v === -Infinity) continue;
        lift[i * K + k] = bright(c, o);
        if (v > top) {
          top = v;
          at = k;
        }
      }
      reach += top;
      order[i] = at < 0 ? { b: 0, n: 0 } : { b: lift[i * K + at], n: c.n };
    }
    if (most + reach < best - FORGET - 4) return;
    // how bright the lamp is: around the middle one of all chips
    order.sort((a, b) => a.b - b.b);
    const half = order.reduce((s, x) => s + x.n, 0) / 2;
    let mid = order[0]?.b ?? 0;
    for (let i = 0, s = 0; i < order.length; i++) {
      s += order[i].n;
      mid = order[i].b;
      if (s >= half) break;
    }
    let fits = -Infinity;
    for (const step of STEPS) {
      let sum = -(((mid + step - USUAL) / ABOUT) ** 2) / 2;
      for (let i = 0; i < M; i++) {
        let top = none[i];
        const n = calm * chips[i].n;
        for (let k = i * K; k < i * K + K; k++) if (speaks[k] > top) top = Math.max(top, speaks[k] + n * dimmed(lift[k] - mid - step));
        sum += top;
      }
      if (sum > fits) {
        fits = sum;
        expo[lamp] = mid + step;
      }
    }
    score[lamp] = most + fits;
    best = Math.max(best, score[lamp]);
  };
  const order: { b: number; n: number }[] = [];

  // every second lamp first; then only where one of those was any good
  const tried = new Map<number, number>();
  groups.forEach((g, at) => {
    if (g.i % 2 || g.j % 2) return;
    for (const q of ROUGH) weigh(at, q);
    tried.set(g.i * 64 + g.j, Math.max(...ROUGH.map((q) => score[at * EACH + q])));
  });
  const rough = best;
  groups.forEach((g, at) => {
    let near = -Infinity;
    for (const i of g.i % 2 ? [g.i - 1, g.i + 1] : [g.i]) for (const j of g.j % 2 ? [g.j - 1, g.j + 1] : [g.j]) near = Math.max(near, tried.get(i * 64 + j) ?? -Infinity);
    if (near < rough - FORGET - 5) return;
    for (let q = 0; q < EACH; q++) if (score[at * EACH + q] === -Infinity) weigh(at, q);
  });

  const lamps: { lamp: number; w: number; g: number }[] = [];
  score.forEach((s, lamp) => { if (s > best - FORGET) lamps.push({ lamp, w: Math.exp(s - best), g: Math.floor(lamp / EACH) }); });
  lamps.sort((a, b) => b.w - a.w);
  lamps.length = Math.min(lamps.length, 160);
  const sum = lamps.reduce((s, l) => s + l.w, 0);
  for (const l of lamps) l.w /= sum;
  const sworn = told.filter((t) => t.p >= 1);

  /** what this chip is under this lamp: one share for every chip of the set */
  const shares = (c: Chip, lamp: number, out: Float64Array, i: number) => {
    let s = 0;
    for (let k = 0; k < K; k++) {
      const o = lamp * size + (k * LEVELS + c.l) * 3;
      s += out[i * K + k] = (unlike(c, o, tight(c, set[k].off)) ** -4 + 1e-7) * before(c, k) * shade(bright(c, o) - expo[lamp]);
    }
    for (let k = 0; k < K; k++) out[i * K + k] /= s;
  };
  /** ... for everything in the picture, lamp by lamp */
  const around = lamps.map(({ lamp }) => {
    const out = new Float64Array(M * K);
    for (let i = 0; i < M; i++) shares(chips[i], lamp, out, i);
    return out;
  });

  return {
    lamp: { red: lamps.reduce((s, l) => s + l.w * groups[l.g].red, 0), blue: lamps.reduce((s, l) => s + l.w * groups[l.g].blue, 0) },
    could(paint) {
      const c = chipOf(paint);
      const few = lamps.slice(0, 12);
      return few.reduce((yes, { lamp, w }) => {
        const at = set.map((_, k) => {
          const o = lamp * size + (k * LEVELS + c.l) * 3;
          return [0, 1].map((q) => table[o + q] * (1 - c.f) + table[o + 3 + q] * c.f);
        });
        const between = AROUND.every(([x, y]) => c.r * x + c.g * y <= Math.max(...at.map(([r, g]) => r * x + g * y)) + BETWEEN);
        return yes + (between ? w : -w);
      }, 0) > 0;
    },
    name(stack) {
      const { paint } = stack;
      const n = paint.length;
      const these = chipsOf(stack);
      /* Chips that look the same ARE the same: nine orange ones may all be taken for something
         else together, but not one of them alone. So the question is asked once per kind. */
      const kinds: { c: Chip; of: number[] }[] = [];
      const close = (i: number, j: number) => {
        const [a, b] = [these[i], these[j]];
        return apart(a, b) < SAME_KIND + 0.5 / Math.sqrt(2 * Math.min(tight(a), tight(b))) - 0.5 * SEEN && Math.abs(a.l + a.f - b.l - b.f) * LEVEL < 0.45;
      };
      const pairs = these.flatMap((a, i) => these.slice(i + 1).map((b, j) => ({ i, j: i + 1 + j, d: apart(a, b) }))).sort((a, b) => a.d - b.d);
      const group = these.map((_, i) => [i]);
      for (const { i, j } of pairs) {
        if (group[i] === group[j]) continue;
        if (!group[i].every((a) => group[j].every((b) => close(a, b)))) continue;
        const both = [...group[i], ...group[j]];
        for (const q of both) group[q] = both;
      }
      for (const of of new Set(group)) {
        const mean = [0, 1, 2].map((c) => of.reduce((s, i) => s + paint[i][c], 0) / of.length);
        kinds.push({ c: { ...chipOf(mean), ...hear(of.map((i) => these[i])) }, of });
      }
      const G = kinds.length;
      /* What somebody has said about a chip holds for every chip that looks just like it. */
      const twin = kinds.map(({ c }) => {
        let near = 0;
        let k = -1;
        for (const t of sworn) {
          const v = Math.exp(-2 * apart(c, t) ** 2 * tight(t, TOLD) - (((c.l + c.f - t.l - t.f) * LEVEL) ** 2) / 0.5);
          if (v > near) {
            near = v;
            k = t.k;
          }
        }
        return { near, k };
      });
      /* Two kinds that are clearly not alike are not the same chip. If the ones over there are
         orange, these here are red, and not orange ones that came out strangely. */
      const others = kinds.map(({ c, of }) => chips.flatMap((o, j) => {
        // a single chip may have been measured in the wrong place, three of them have not
        const wrong = Math.max(DOUBLE, SINGLE / Math.min(of.length, o.n) ** 2);
        const not = (1 - wrong) * (1 - Math.exp(-((Math.max(0, apart(c, o) - ALIKE) / ALIKE) ** 2) / 2));
        return not > 0.05 ? [{ j, not }] : [];
      }));
      const under = lamps.map(({ lamp }, l) => {
        const share = new Float64Array(G * K);
        for (let i = 0; i < G; i++) {
          shares(kinds[i].c, lamp, share, i);
          let s = 0;
          for (let k = 0; k < K; k++) {
            let v = share[i * K + k];
            let taken = 0;
            for (const { j, not } of others[i]) taken = Math.max(taken, not * around[l][j * K + k]);
            v *= 1 - taken;
            if (twin[i].k >= 0) v = k === twin[i].k ? Math.max(v, twin[i].near) : v * (1 - 0.98 * twin[i].near);
            s += share[i * K + k] = v;
          }
          for (let k = 0; k < K; k++) share[i * K + k] /= s;
        }
        return share;
      });
      const mean = new Float64Array(G * K);
      under.forEach((share, l) => { for (let i = 0; i < mean.length; i++) mean[i] += lamps[l].w * share[i]; });
      // the lines worth asking for: what the likeliest lamps say, and one kind changed at a time
      const lines = new Map<string, number[]>();
      const add = (line: number[]) => { if (lines.size < 24) lines.set(line.join(), line); };
      const top = (of: Float64Array, i: number, not = -1) => {
        let k = -1;
        for (let q = 0; q < K; q++) if (q !== not && (k < 0 || of[i * K + q] > of[i * K + k])) k = q;
        return k;
      };
      const usual = kinds.map((_, i) => top(mean, i));
      add(usual);
      for (const share of under.slice(0, 40)) {
        add(kinds.map((_, i) => top(share, i)));
        if (lines.size > 11) break;
      }
      const doubts = kinds.map((_, i) => ({ i, k: top(mean, i, usual[i]) })).filter(({ i, k }) => k >= 0 && mean[i * K + k] > 0.01)
        .sort((a, b) => mean[b.i * K + b.k] - mean[a.i * K + a.k]);
      for (const { i, k } of doubts) add(usual.map((q, j) => (j === i ? k : q)));
      const read = [...lines.values()].map((line) => ({
        line,
        p: under.reduce((s, share, l) => s + lamps[l].w * line.reduce((p, k, i) => p * share[i * K + k], 1), 0),
      })).sort((a, b) => b.p - a.p);
      const each = <T>(of: (kind: number) => T): T[] => {
        const out = new Array<T>(n);
        kinds.forEach((g, i) => { for (const q of g.of) out[q] = of(i); });
        return out;
      };
      const win = read[0]?.line ?? [];
      return {
        lines: read.filter((r, i) => !i || r.p > 0.002).map(({ line, p }) => ({ colors: each((i) => set[line[i]].color), p })),
        each: each((i) => mean[i * K + win[i]]),
        instead: each((i) => { const o = top(mean, i, win[i]); return o >= 0 ? set[o].color : null; }),
      };
    },
  };
}
/** two chips of one kind in one picture are hardly ever further apart than this */
const SAME_KIND = 0.022;
/** ... and how often two kinds that are much further apart than `ALIKE` are the same chip after all */
const ALIKE = 0.032;
const DOUBLE = 0.03;
const SINGLE = 0.6;
/** how far outside the colours of the set something may lie and still be chips */
const BETWEEN = 0.035;
const AROUND = Array.from({ length: 24 }, (_, i) => [Math.cos((i * Math.PI) / 12), Math.sin((i * Math.PI) / 12)]);
const STEPS = [0, -0.14, 0.14, -0.3, 0.3, -0.5, 0.5];
