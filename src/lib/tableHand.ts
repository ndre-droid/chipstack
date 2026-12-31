/**
 * What a finger is doing at the table, for the big screen.
 *
 * The ledger tells the wall what HAS happened. While chips are being carried nothing has
 * happened yet, and the wall stood still until they were let go. This is the missing half:
 * whose chips are in the hand, how many, and where they hang right now.
 *
 * "Where" cannot be a pixel: the table on a phone is tall, the one on a television is wide.
 * It is said in relation to the people instead (and to the case and the middle), on a round
 * table both sides know. Right in front of somebody is right in front of them on both, half
 * way between two is half way.
 *
 * Pure, apart from the clock in HandPost: tableHand.test.ts.
 */
import { BANK } from './chipFlows.ts';
import { RAIL_W, type TableFit } from './tableFit.ts';

export interface TableHand {
  /** which gesture this belongs to; later ones are bigger, also after the app was restarted */
  g: number;
  /** carried · put down, and the amount is being asked · done, the ledger says the rest · let go */
  is: 'up' | 'ask' | 'done' | 'back';
  /** a player, or the case */
  from: string;
  /** whom it would go to if it were let go now */
  over: string | null;
  /** the chips by value, as many as a hand holds */
  chips: number[];
  /** where they hang, on the round table */
  x: number;
  y: number;
  /** how much it is, in money; null as long as nobody has said */
  amount: number | null;
}

export interface Spot {
  x: number;
  z: number;
}

type Point = [number, number];

/** Everybody's place on the round table: clockwise from the left of the case. */
function roundPlaces(ids: string[]): Map<string, Point> {
  const open = 50;
  const m = new Map<string, Point>();
  ids.forEach((id, i) => {
    const a = ((90 + open + ((i + 0.5) / ids.length) * (360 - 2 * open)) * Math.PI) / 180;
    m.set(id, [Math.cos(a) * 0.72, Math.sin(a) * 0.72]);
  });
  m.set(BANK, [-0.4, 1.45]);
  m.set('', [0, 0]);
  return m;
}

/** The same places as they are on this screen: in front of everybody, where their chips are. */
function ownPlaces(fit: Pick<TableFit, 'a' | 'b'>, at: Map<string, Spot>, caseAt: Spot): Map<string, Point> {
  const [w, h] = [fit.a + RAIL_W, fit.b + RAIL_W];
  const m = new Map<string, Point>();
  for (const [id, p] of at) m.set(id, [p.x / w, p.z / h]);
  m.set(BANK, [caseAt.x / w, caseAt.z / h]);
  m.set('', [0, 0]);
  return m;
}

/** A point among these places, among those: whatever is close to a place stays close to it. */
function carryOver([x, y]: Point, from: Map<string, Point>, to: Map<string, Point>): Point {
  let sx = 0;
  let sy = 0;
  let sum = 0;
  for (const [id, [ax, ay]] of from) {
    const b = to.get(id);
    if (!b) continue;
    const w = 1 / ((x - ax) ** 2 + (y - ay) ** 2 + 1e-5) ** 1.5;
    sx += w * (b[0] + x - ax);
    sy += w * (b[1] + y - ay);
    sum += w;
  }
  return sum ? [sx / sum, sy / sum] : [x, y];
}

/** From this screen's table to the round one, to two digits: that is a hair's breadth. */
export function toRound(fit: Pick<TableFit, 'a' | 'b'>, at: Map<string, Spot>, caseAt: Spot, p: Spot): { x: number; y: number } {
  const [x, y] = carryOver([p.x / (fit.a + RAIL_W), p.z / (fit.b + RAIL_W)], ownPlaces(fit, at, caseAt), roundPlaces([...at.keys()]));
  return { x: Math.round(x * 200) / 200, y: Math.round(y * 200) / 200 };
}

/** ...and from there onto this screen's. */
export function fromRound(fit: Pick<TableFit, 'a' | 'b'>, at: Map<string, Spot>, caseAt: Spot, p: { x: number; y: number }): Spot {
  const [x, y] = carryOver([p.x, p.y], roundPlaces([...at.keys()]), ownPlaces(fit, at, caseAt));
  return { x: x * (fit.a + RAIL_W), z: y * (fit.b + RAIL_W) };
}

/** the chips have been let go: this long the ledger may take to say what became of them */
export const OWED_MS = 8000;

/**
 * The wall's side of it: which gesture is going on, and which of the chips that travel are the
 * ones in the hand?
 *
 * The hand and the ledger come by different ways, and either can be first. And somebody who
 * hands out buy-ins has the next one in the hand before the wall has heard what became of the
 * last. So a gesture stays in mind until the ledger has said its part, and the other way round.
 */
export class HandWatch {
  /** the gesture that is going on */
  now: { g: number; from: string; over: string | null } | null = null;
  /** everything up to this one is over */
  private past = 0;
  /** let go, and the ledger has not said anything yet */
  private owed: { from: string; over: string | null; till: number }[] = [];
  /** the ledger has said it, and nobody knew yet that they had been let go */
  private came: { from: string; to: string; till: number }[] = [];

  /** A message has come. `new`: somebody picks up chips; `same`: they are still carrying them;
   *  `end`: they are not any more, and nothing has become of it that is not on the table
   *  already; null: it is about something that is long over. */
  hear(h: Pick<TableHand, 'g' | 'is' | 'from' | 'over'>, old: boolean, t: number): 'new' | 'same' | 'end' | null {
    if (old) this.past = Math.max(this.past, h.g);
    if (h.g <= this.past) return null;
    const same = this.now?.g === h.g;
    if (this.now && !same) {
      const last = this.now;
      if (!this.came.some((f) => f.till > t && f.from === last.from)) this.owed.push({ from: last.from, over: last.over, till: t + OWED_MS });
      this.came = [];
    }
    if (h.is === 'back' || (h.is === 'done' && this.came.some((f) => f.till > t && f.from === h.from && f.to === h.over))) {
      this.past = h.g;
      this.now = null;
      this.came = [];
      return 'end';
    }
    this.now = { g: h.g, from: h.from, over: h.over };
    return same ? 'same' : 'new';
  }

  /** These chips travel now. True: they are the ones in the hand, which is empty after that. */
  ledger(flows: { from: string; to: string }[], t: number): boolean {
    let mine = false;
    for (const f of flows) {
      const i = this.owed.findIndex((o) => o.till > t && o.from === f.from && (!o.over || o.over === f.to));
      if (i >= 0) this.owed.splice(i, 1);
      else if (this.now?.from === f.from && (!this.now.over || this.now.over === f.to)) mine = true;
      else if (this.now) this.came.push({ from: f.from, to: f.to, till: t + OWED_MS });
    }
    if (mine) this.end();
    return mine;
  }

  /** Nobody has been heard of for too long. */
  end() {
    if (this.now) this.past = Math.max(this.past, this.now.g);
    this.now = null;
    this.came = [];
  }
}

/** no more often than this, even if the connection could */
const GAP_MS = 150;
/** a finger that keeps still says so now and then, or the wall would put the chips back */
export const STILL_MS = 4000;
/** nothing heard for so long: the phone has been put away, or has lost its connection */
export const LOST_MS = 10_000;
/** ...while it asks for the amount, people are still discussing it */
export const ASK_LOST_MS = 180_000;
/** a message that has not arrived by now is not worth waiting for: the next one is truer */
const STUCK_MS = 2500;

/**
 * Tells the wall where the hand is, as often as the connection takes it and never more: one
 * message on its way at a time, and only the newest one waits. Nothing is ever sent twice, and
 * nothing here can hold up the ledger, which goes its own way (lib/liveSyncQueue).
 */
export class HandPost {
  private next: TableHand | null = null;
  private busy = false;
  private last = -Infinity;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private still: ReturnType<typeof setTimeout> | null = null;
  private send: (h: TableHand) => Promise<unknown>;
  private gap: number;
  private stillMs: number;

  constructor(send: (h: TableHand) => Promise<unknown>, gap = GAP_MS, stillMs = STILL_MS) {
    this.send = send;
    this.gap = gap;
    this.stillMs = stillMs;
  }

  put(h: TableHand) {
    this.next = h;
    this.go();
  }

  /** the table is closed: whatever is still waiting is of no use to anybody */
  stop() {
    this.next = null;
    if (this.timer) clearTimeout(this.timer);
    if (this.still) clearTimeout(this.still);
    this.timer = this.still = null;
  }

  private go() {
    if (this.busy || this.timer || !this.next) return;
    const wait = this.last + this.gap - Date.now();
    if (wait > 0) {
      this.timer = setTimeout(() => {
        this.timer = null;
        this.go();
      }, wait);
      return;
    }
    const h = this.next;
    this.next = null;
    this.busy = true;
    this.last = Date.now();
    if (this.still) clearTimeout(this.still);
    this.still = h.is === 'up' || h.is === 'ask' ? setTimeout(() => this.put(h), this.stillMs) : null;
    const stuck = new Promise((done) => setTimeout(done, STUCK_MS));
    // offline, or refused: the wall sees the result as it always has, only not the way there
    void Promise.race([Promise.resolve().then(() => this.send(h)).catch(() => {}), stuck]).then(() => {
      this.busy = false;
      this.go();
    });
  }
}
