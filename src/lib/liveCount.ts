import { inThisLight, type Known } from './chipLight.ts';
import type { Seen } from './chipOdds.ts';
import type { FoundStack, Part, ScanColor } from './chipScan.ts';
import type { Taken } from './phoneEye.ts';

/**
 * Many looks at the same stacks make one count.
 *
 * The camera stays on while somebody walks round the table with the phone, and a few times
 * a second lib/phoneEye says what it sees. One look can be wrong: a hand moved, a chip edge
 * fell between two pixels. So the stacks are followed from picture to picture, what every
 * look says about them is added up, and only when all of them have held still for long
 * enough is the player counted. Then the same stacks have to leave the picture before the
 * next player can be: nobody is counted twice.
 *
 * What is NOT in the picture is the dangerous part. A stack that is cut off by the edge or
 * hidden behind another one would make a player poorer without anybody noticing, so as long
 * as there is a sign of that, nothing is taken by itself.
 *
 * Pure: a list of looks goes in, a decision comes out. The camera and the clock are
 * somebody else's.
 */
export interface LiveStack {
  found: FoundStack;
  /** edges of the chips in the last look, 0 = top, 1 = table */
  rungs: number[];
  parts: Part[];
  /** how sure the number and the colours are, all looks together */
  p: number;
  /** ... and the colours alone, held against the chips that are known by now */
  hue: number;
  sure: boolean;
  /** looks it was in */
  looks: number;
  /** all looks together, in the form the money is weighed with */
  seen: Seen;
}
export interface Live {
  stacks: LiveStack[];
  /** `empty`: nothing to see; `taken`: these have just been counted, move on;
      `again`: whose are these? Either the picture was somewhere else in between and there are
      the same chips once more, or it never moved and the chips are others: the next player's,
      or the last one's, who has just moved them? Only somebody at the table knows;
      `counting`: looking; `steady`: this is the count */
  state: 'empty' | 'taken' | 'again' | 'counting' | 'steady';
  /** 0–1, how far along `counting` is */
  progress: number;
  /** it has been looking for long and is still not sure */
  stuck: boolean;
  /** What is in the way: the phone moves; a stack may be cut off by the edge; there are
      chips that belong to no stack; a colour or a number is not clear yet. */
  why: 'moving' | 'edge' | 'stray' | 'colour' | 'number' | null;
}

interface Spot {
  x: number;
  y: number;
  w: number;
  h: number;
}
interface Held extends Spot {
  found: FoundStack;
  rungs: number[];
  steep: boolean;
  first: number;
  last: number;
  looks: number;
  numbers: Map<number, number>;
  runs: Map<number, number[]>;
  tints: Map<string, number>;
  /** what its colours look like: the sum over the looks that saw so many of them */
  tones: Map<number, { sum: number[][]; looks: number }>;
  /** pictures in which every other stack was there and this one was not */
  missed: number;
}

/** what a number gets that a look did not even consider */
const NOWHERE = Math.log(0.002);
const NO_TINT = Math.log(0.01);
/** Looks at one picture after the other are not independent: ten of them count like four.
    What the light does to a colour is the same in every one of them: ten like one and a half. */
const weight = (looks: number) => looks ** -0.4;
const weightOfColour = (looks: number) => looks ** -0.8;
export const SURE = 0.9;
/** sure enough of a colour to hold others against it */
export const CERTAIN = 0.85;
/** sure enough to be written down at once; below that it is worth waiting a moment longer */
const QUITE = 0.975;
const PATIENCE_MS = 2200;
const PATIENCE_LOOKS = 9;
/** A number gets clearer with every look. A colour does not: what a warm lamp does to a red
    chip it does in every picture. So nobody is made to wait for it. The stack is taken with
    the question open, and the money on the table answers it at the end of the round. */
const COLOUR_MS = 1300;
const COLOUR_LOOKS = 5;
/** at least so many looks, and at least so long */
const LOOKS = 3;
const HOLD_MS = 450;
const STUCK_MS = 3500;
/** in stack widths: how far everything may move from one look to the next, how much room
    there has to be beside the last stack, and how much of other chips may be in sight */
const CALM = 0.45;
const ROOM = 0.3;
const STRAY = 0.08;
/** Two looks, and the stacks stand somewhere else: how far a hand can have moved in between,
    in stack widths, to begin with and per second. The neighbour's stacks are further away. */
const JUMP = 2;
const JUMP_PER_S = 8;

const soft = <K>(scores: Map<K, number>, k: number): { key: K; p: number }[] => {
  const all = [...scores].map(([key, s]) => ({ key, s: s * k }));
  const most = Math.max(...all.map((a) => a.s));
  const sum = all.reduce((t, a) => t + Math.exp(a.s - most), 0);
  return all.map((a) => ({ key: a.key, p: Math.exp(a.s - most) / sum })).sort((a, b) => b.p - a.p);
};
function add<K>(scores: Map<K, number>, looks: number, said: Map<K, number>, floor: number) {
  for (const k of said.keys()) if (!scores.has(k)) scores.set(k, looks * floor);
  for (const [k, s] of scores) scores.set(k, s + Math.max(floor, said.has(k) ? Math.log(said.get(k)! + 1e-9) : floor));
}

const nothing = (): Live => ({ stacks: [], state: 'empty', progress: 0, stuck: false, why: null });

/** what was counted: colours from top to bottom, and how many chips */
interface Pile {
  colors: string;
  n: number;
}
const same = (a: Pile, b: Pile) => a.colors === b.colors && Math.abs(a.n - b.n) <= 1;
/** how many of these are among those, in the same order from left to right */
const among = (these: Pile[], those: Pile[]) => {
  let row = new Array<number>(those.length + 1).fill(0);
  for (const a of these) {
    const next = [0];
    those.forEach((b, i) => next.push(same(a, b) ? row[i] + 1 : Math.max(row[i + 1], next[i])));
    row = next;
  }
  return row[those.length];
};

const spot = (f: FoundStack): Spot => ({ x: (f.top[0] + f.bottom[0]) / 2, y: (f.top[1] + f.bottom[1]) / 2, w: f.width, h: f.bottom[1] - f.top[1] });

export class LiveCount {
  private held: Held[] = [];
  /** what was counted last: its stacks are still being followed until they are gone */
  private done: { piles: Pile[]; gone: boolean; swung: boolean } | null = null;
  private since = 0;
  private last = 0;
  private strange = 0;
  private quiet: number | null = null;
  /** how far the picture moved with the last look, and what stands around in it */
  private moved = 0;
  private stray: number[] = [];

  /** height over width of the picture: positions are thousandths of each side */
  private readonly tall: number;
  /** chips whose colour is certain, in this light */
  private readonly known: () => Known[];
  constructor(tall = 1, known: () => Known[] = () => []) {
    this.tall = tall;
    this.known = known;
  }

  /** one more look */
  feed(taken: Taken, now: number): Live {
    const dt = Math.min(0.5, (now - this.last) / 1000);
    this.last = now;
    if (!taken.stacks.length) {
      this.quiet ??= now;
      if (this.done) this.done.swung = true;
      // a single empty look is a shaking hand, half a second of them is a different place
      if (now - this.quiet > 450) this.leave();
      return this.held.length ? this.say(now) : nothing();
    }
    this.quiet = null;
    const now2 = taken.stacks.map((s) => ({ ...s, ...spot(s.found) }));
    const pairs = this.match(now2);
    // the middle one of all the ways: one stack that was measured differently is not a movement
    const ways = [...pairs].map(([i, h]) => Math.hypot(now2[i].x - h.x, (now2[i].y - h.y) * this.tall) / h.w).sort((a, b) => a - b);
    const way = ways.length ? ways[ways.length >> 1] : 0;
    /* The next player's stacks may stand just as far apart, and be just as high. Then it is
       the chips that say so: another number, another colour. */
    const other = [...pairs].filter(([i, h]) => this.other(h, now2[i])).length;
    const same = pairs.size > 0 && pairs.size >= 0.6 * Math.min(this.held.length, now2.length) && pairs.size * 2 >= Math.max(this.held.length, now2.length) - 1
      && way <= JUMP + JUMP_PER_S * dt && !(other && other * 2 >= pairs.size);
    /* Is the phone on its way to somebody else? Not if most stacks stand where they stood,
       whatever has become of them in the meantime. */
    const inPlace = taken.stacks.filter(({ found: a }) => this.held.some(({ found: b }) =>
      Math.hypot(a.bottom[0] - b.bottom[0], (a.bottom[1] - b.bottom[1]) * this.tall) < 0.35 * b.width && a.width < 1.25 * b.width && b.width < 1.25 * a.width)).length;
    if (this.done && this.held.length && inPlace * 2 < Math.min(this.held.length, taken.stacks.length)) this.done.swung = true;
    if (this.held.length && !same) {
      if (++this.strange < 2) return this.say(now);
      this.leave();
    }
    this.strange = 0;
    if (!this.held.length) this.since = now;
    this.stray = [...this.stray.slice(-4), taken.stray];
    this.moved = same ? way : 0;
    const missing = new Set(this.held);
    now2.forEach((s, i) => {
      const old = same ? pairs.get(i) : undefined;
      const h: Held = old ?? { x: 0, y: 0, w: 0, h: 0, found: s.found, rungs: [], steep: false, first: now, last: now, looks: 0, numbers: new Map(), runs: new Map(), tints: new Map(), tones: new Map(), missed: 0 };
      if (old) missing.delete(old);
      else this.held.push(h);
      Object.assign(h, { x: s.x, y: s.y, w: s.w, h: s.h, found: s.found, rungs: s.rungs, steep: s.seen.steep, last: now, missed: 0 });
      if (s.seen.counts.length) add(h.numbers, h.looks, new Map(s.seen.counts.map((c) => [c.n, c.p])), NOWHERE);
      for (const c of s.seen.counts) if (c.runs.length === s.seen.colors.length || !h.runs.has(c.n)) h.runs.set(c.n, c.runs);
      add(h.tints, h.looks, new Map((s.seen.tints ?? [{ colors: s.seen.colors, p: 1 }]).map((c) => [c.colors.join(), c.p])), NO_TINT);
      if (s.seen.tones) {
        const old = h.tones.get(s.seen.tones.length);
        h.tones.set(s.seen.tones.length, { sum: s.seen.tones.map((t, i) => t.map((v, c) => v + (old?.sum[i][c] ?? 0))), looks: (old?.looks ?? 0) + 1 });
      }
      h.looks++;
    });
    for (const h of missing) h.missed++;
    // seen once or twice and then never again: it was not a stack
    this.held = this.held.filter((h) => h.missed < Math.min(4, 2 + h.looks / 3)).sort((a, b) => a.x - b.x);
    return this.say(now);
  }

  /** This count has been taken: wait for these stacks to leave. `felt`: somebody notices when
      the phone is turned and will say so (`swing`). Without that, other chips have to do. */
  take(felt = false) {
    this.done = { piles: this.piles(), gone: false, swung: !felt };
  }
  /** Whatever is in the picture is nobody's: the player it belongs to is left out. */
  pass(felt = false) {
    if (this.held.length && !this.done) this.take(felt);
  }
  /** The phone has been turned since the last count. */
  swing() {
    if (this.done) this.done.swung = true;
  }
  /** Start over, whatever is in the picture (another player was chosen by hand). */
  reset() {
    this.held = [];
    this.stray = [];
    this.done = null;
    this.strange = 0;
  }

  private piles(): Pile[] {
    return this.held.map((h) => ({ colors: soft(h.tints, 1)[0]?.key ?? '', n: soft(h.numbers, 1)[0]?.key ?? 0 }));
  }
  private leave() {
    this.held = [];
    this.stray = [];
    if (this.done) this.done.gone = true;
  }
  /** Is this clearly not the stack that has stood here so far? */
  private other(h: Held, { seen }: Taken['stacks'][number]) {
    const n = soft(h.numbers, weight(h.looks))[0];
    const c = soft(h.tints, weightOfColour(h.looks))[0];
    const n1 = seen.counts[0];
    const c1 = seen.tints?.[0];
    return (n?.p > 0.8 && n1?.p > 0.8 && Math.abs(n.key - n1.n) > 1) || (c?.p > 0.9 && !!c1 && c1.p > 0.9 && c.key !== c1.colors.join());
  }

  /** Which of the stacks followed so far is which of these? The hand has moved: try every shift. */
  private match(next: Spot[]): Map<number, Held> {
    let best = new Map<number, Held>();
    let off = Infinity;
    const near = (a: Spot, b: Spot, dx: number, dy: number) => Math.hypot(a.x + dx - b.x, (a.y + dy - b.y) * this.tall) / b.w;
    /** as wide and as high as before: somebody else's two stacks may stand just as far apart */
    const alike = (a: Spot, b: Spot) =>
      a.w < b.w * 1.35 && b.w < a.w * 1.35 && Math.abs(a.h / a.w - b.h / b.w) * this.tall < 0.25;
    for (const h of this.held) {
      for (const s of next) {
        const dx = s.x - h.x;
        const dy = s.y - h.y;
        const found = new Map<number, Held>();
        let sum = 0;
        for (const o of this.held) {
          let k = -1;
          let least = 0.5;
          next.forEach((t, i) => {
            const d = near(o, t, dx, dy);
            if (d < least && !found.has(i) && alike(o, t)) { least = d; k = i; }
          });
          if (k >= 0) { found.set(k, o); sum += least; }
        }
        // the smaller the jump the better, all else being equal
        const cost = sum + 0.02 * Math.hypot(dx, dy * this.tall) / h.w;
        if (found.size > best.size || (found.size === best.size && cost < off)) { best = found; off = cost; }
      }
    }
    return best;
  }

  private say(now: number): Live {
    const colours = this.held.map((h) => {
      const tints = soft(h.tints, weightOfColour(h.looks)).map((t) => ({ colors: (t.key ? t.key.split(',') : []) as ScanColor[], p: t.p })).slice(0, 6);
      const seen = h.tones.get(tints[0]?.colors.length);
      return { tints, tones: seen?.sum.map((t) => t.map((v) => v / seen.looks)) };
    });
    const known = this.known();
    const stacks: LiveStack[] = this.held.map((h, me) => {
      const numbers = soft(h.numbers, weight(h.looks));
      const { tones } = colours[me];
      // held against what is certain: from before, and in the same picture
      const beside = colours.flatMap((o, i) => (i !== me && o.tones && o.tints[0].p >= CERTAIN ? o.tints[0].colors.map((color, k) => ({ color, tone: o.tones![k], p: o.tints[0].p })) : []));
      const tints = inThisLight(colours[me].tints, tones, [...known, ...beside]);
      const colors = tints[0]?.colors ?? [];
      const counts = numbers.slice(0, 6).map(({ key: n, p }) => ({ n, p, runs: h.runs.get(n) ?? [n] }));
      const best = counts[0];
      const runs = best && best.runs.length === colors.length ? best.runs : colors.length === 1 && best ? [best.n] : null;
      const p = (best?.p ?? 0) * (tints[0]?.p ?? 0);
      return {
        found: { ...h.found, colors },
        rungs: h.rungs,
        parts: runs ? colors.map((color, i) => ({ color, n: runs[i] })) : [],
        p: runs ? p : 0,
        hue: tints[0]?.p ?? 0,
        sure: !!runs && p >= SURE && h.looks >= LOOKS,
        looks: h.looks,
        // the colours as they were seen; what they are held against is known better at the end
        seen: { colors: colours[me].tints[0]?.colors ?? [], tints: colours[me].tints, ...(tones ? { tones } : {}), guess: null, clear: true, steep: h.steep, hidden: false, counts, looks: [] },
      };
    });
    if (!stacks.length) return nothing();
    if (this.done) {
      const { piles, gone, swung } = this.done;
      const here = this.piles();
      const known = among(here, piles);
      // one or two still open, or one more than before: still the same
      if (!gone && known * 2 >= Math.min(here.length, piles.length)) return { stacks, state: 'taken', progress: 1, stuck: false, why: null };
      if (!swung || (known >= Math.max(1, here.length - (here.length > 3 ? 1 : 0)) && Math.abs(here.length - piles.length) < 2)) {
        return { stacks, state: 'again', progress: 0, stuck: false, why: null };
      }
      // one look is not enough to say that these are somebody else's
      if (stacks.some((s) => s.looks < 2)) return { stacks, state: 'counting', progress: 0, stuck: false, why: null };
      this.done = null;
      this.since = now;
    }
    const long = now - this.since;
    const enough = Math.min(...stacks.map((s) => Math.min(1, s.looks / LOOKS) * Math.min(1, (s.seen.counts[0]?.p ?? 0) / QUITE)));
    const cut = this.held.some((h) => h.x - h.w * (0.5 + ROOM) < 0 || h.x + h.w * (0.5 + ROOM) > 1000);
    // the middle one of the last looks: a hand that passes through the picture is not a stack
    const beside = [...this.stray].sort((a, b) => a - b)[this.stray.length >> 1] > STRAY;
    const number = (s: LiveStack) => s.seen.counts[0]?.p ?? 0;
    const seen = Math.min(...stacks.map((s) => s.looks));
    const least = long > PATIENCE_MS && seen >= PATIENCE_LOOKS ? SURE : QUITE;
    const counted = seen >= LOOKS && stacks.every((s) => s.parts.length > 0 && number(s) >= least);
    const named = stacks.every((s) => s.p >= least) || (long > COLOUR_MS && seen >= COLOUR_LOOKS);
    const steady = this.held.every((h) => h.missed === 0) && counted && named && !cut && !beside && this.moved < CALM && long >= HOLD_MS;
    const worst = stacks.reduce((a, b) => (b.p < a.p ? b : a));
    return {
      stacks,
      state: steady ? 'steady' : 'counting',
      progress: steady ? 1 : 0.95 * enough,
      stuck: !steady && long > STUCK_MS,
      why: steady ? null : cut ? 'edge' : this.moved >= CALM ? 'moving' : beside ? 'stray' : worst.hue < number(worst) ? 'colour' : 'number',
    };
  }
}
