import { isClear, readPicture, type Seen } from './chipOdds.ts';
import type { Known } from './chipNames.ts';
import type { FoundStack, Part, ScanChip, ScanColor } from './chipScan.ts';
import type { Taken } from './phoneEye.ts';

/**
 * Many looks at the same stacks make one count.
 *
 * The camera stays on while somebody walks round the table with the phone, and a few times
 * a second lib/phoneEye says what it sees. One look can be wrong: a hand moved, a chip edge
 * fell between two pixels. So the stacks are followed from picture to picture, and what every
 * look says about them is added up: the numbers as probabilities, the colours as a mean of
 * every single chip. Then all stacks together are held against one lamp (lib/chipNames).
 *
 * It only ever says what it sees. Nothing is written down until somebody presses the button:
 * `steady` means that pressing it now is a good idea. After that the same stacks have to
 * leave the picture before the next player can be counted: nobody is counted twice.
 *
 * What is NOT in the picture is the dangerous part. A stack that is cut off by the edge or
 * hidden behind another one would make a player poorer without anybody noticing, so as long
 * as there is a sign of that, it says so.
 *
 * Pure: a list of looks goes in, a decision comes out. The camera and the clock are
 * somebody else's.
 */
export interface LiveStack {
  found: FoundStack;
  /** the edges of its chips in the last look, for every number it could be (`rungsOf` in lib/chipScan) */
  rungs: number[][];
  /** every chip, from top to bottom */
  line: ScanColor[];
  /** how sure the colour of each of them is */
  each: number[];
  /** the same chips, one entry per colour */
  parts: Part[];
  /** how sure the number and the colours are, all looks together */
  p: number;
  /** ... and the colours alone */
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
      `counting`: looking; `steady`: nothing is in the way any more, this is the count */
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
  rungs: number[][];
  steep: boolean;
  first: number;
  last: number;
  looks: number;
  numbers: Map<number, number>;
  /** what its chips look like, if there are so many: the sum over the looks that thought so */
  paint: Map<number, { sum: number[][]; votes: number[][]; looks: number }>;
  /** what it was read as the last time */
  line: ScanColor[];
  /** pictures in which every other stack was there and this one was not */
  missed: number;
}

/** what a number gets that a look did not even consider */
const NOWHERE = Math.log(0.002);
/** Looks at one picture after the other make the same mistakes: ten of them count like two.
    (On the test tables seven looks at the same picture were right no more often than one.) */
const weight = (looks: number) => looks ** -0.7;
/** as sure of the number as it has to be; after a while a little less will do */
const QUITE = 0.975;
const ENOUGH = 0.9;
const PATIENCE_MS = 2200;
const PATIENCE_LOOKS = 9;
/** A number gets clearer with every look. A colour does not: what a lamp does to a chip it
    does in every picture. So nobody is made to wait for it; the question comes after. */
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

/** how different two chips look, in shares of red, green and blue */
const apart = (a: number[], b: number[]) => {
  const [p, q] = [a, b].map((c) => c.map((v) => v / Math.max(1, c[0] + c[1] + c[2])));
  return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
};
/** further apart than this on average, two stacks are not the same one */
const OTHER = 0.07;

const nothing = (): Live => ({ stacks: [], state: 'empty', progress: 0, stuck: false, why: null });

/** what was counted: every chip from top to bottom */
type Pile = ScanColor[];
/** the same stack, or the same one misread by a chip */
const same = (a: Pile, b: Pile) => {
  const left = new Map<ScanColor, number>();
  for (const c of a) left.set(c, (left.get(c) ?? 0) + 1);
  for (const c of b) left.set(c, (left.get(c) ?? 0) - 1);
  return Math.abs(a.length - b.length) <= 1 && [...left.values()].reduce((s, v) => s + Math.abs(v), 0) <= (a.length > 4 ? 2 : 1);
};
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
  private stray: Taken['stray'][] = [];

  /** the set, and how likely each chip of it is to be on the table */
  private readonly chips: ScanChip[];
  /** height over width of the picture: positions are thousandths of each side */
  private readonly tall: number;
  /** chips whose colour is certain, in this light */
  private readonly known: () => Known[];
  constructor(chips: ScanChip[], tall = 1, known: () => Known[] = () => []) {
    this.chips = chips;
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
      const h: Held = old ?? { x: 0, y: 0, w: 0, h: 0, found: s.found, rungs: [], steep: false, first: now, last: now, looks: 0, numbers: new Map(), paint: new Map(), line: [], missed: 0 };
      if (old) missing.delete(old);
      else this.held.push(h);
      Object.assign(h, { x: s.x, y: s.y, w: s.w, h: s.h, found: s.found, rungs: s.rungs, steep: s.seen.steep, last: now, missed: 0 });
      if (s.seen.counts.length) add(h.numbers, h.looks, new Map(s.seen.counts.map((c) => [c.n, c.p])), NOWHERE);
      for (const c of s.seen.counts) {
        const old = h.paint.get(c.n);
        const plus = (now: number[][], so: number[][] | undefined) => now.map((q, i) => q.map((v, k) => v + (so?.[i][k] ?? 0)));
        h.paint.set(c.n, { sum: plus(c.paint, old?.sum), votes: plus(c.votes ?? [], old?.votes), looks: (old?.looks ?? 0) + 1 });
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
    return this.held.map((h) => h.line);
  }
  private leave() {
    this.held = [];
    this.stray = [];
    if (this.done) this.done.gone = true;
  }
  /** Is this clearly not the stack that has stood here so far? */
  private other(h: Held, { seen }: Taken['stacks'][number]) {
    const n = soft(h.numbers, weight(h.looks))[0];
    const n1 = seen.counts[0];
    if (!n || !n1) return false;
    if (n.p > 0.8 && n1.p > 0.8 && Math.abs(n.key - n1.n) > 1) return true;
    const [was, is] = [h.paint.get(n.key), seen.counts.find((c) => c.n === n.key)];
    return !!was && !!is && is.paint.reduce((s, q, i) => s + apart(q, was.sum[i]), 0) / is.paint.length > OTHER;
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
    const seen = this.held.map((h): Seen => ({
      clear: true,
      steep: h.steep,
      counts: soft(h.numbers, weight(h.looks)).slice(0, 4).flatMap(({ key: n, p }) => {
        const said = h.paint.get(n);
        const mean = (sum: number[][]) => sum.map((q) => q.map((v) => v / said!.looks));
        return said ? [{ n, p, paint: mean(said.sum), ...(said.votes.length ? { votes: mean(said.votes) } : {}) }] : [];
      }),
    }));
    // all of them in one light
    const { ways, named, light } = readPicture(seen, this.chips, this.known());
    const stacks: LiveStack[] = this.held.map((h, i) => {
      const best = ways[i].list[0];
      h.line = best?.line ?? [];
      const p = best ? best.count * best.colours : 0;
      const next = Math.max(0, ...ways[i].list.slice(1).map((w) => w.count * w.colours));
      return {
        found: h.found, rungs: h.rungs, line: h.line, each: named[i].each, parts: best?.parts ?? [], p, hue: best?.colours ?? 0,
        sure: isClear(p, next) && h.looks >= LOOKS, looks: h.looks, seen: seen[i],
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
    const loose = this.stray.map((of) => of.reduce((sum, s) => sum + (light.could(s.paint) ? s.area : 0), 0)).sort((a, b) => a - b);
    const beside = loose[loose.length >> 1] > STRAY;
    const number = (s: LiveStack) => s.seen.counts[0]?.p ?? 0;
    const looks = Math.min(...stacks.map((s) => s.looks));
    const least = long > PATIENCE_MS && looks >= PATIENCE_LOOKS ? ENOUGH : QUITE;
    const counted = looks >= LOOKS && stacks.every((s) => s.parts.length > 0 && number(s) >= least);
    const clear = stacks.every((s) => s.sure) || (long > COLOUR_MS && looks >= COLOUR_LOOKS);
    const steady = this.held.every((h) => h.missed === 0) && counted && clear && !cut && !beside && this.moved < CALM && long >= HOLD_MS;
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
