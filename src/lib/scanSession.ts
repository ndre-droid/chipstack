import { useEffect, useSyncExternalStore } from 'react';
import { inThisLight, remember, remembered, type Known } from './chipLight.ts';
import { isDone, isSure, LIVE_PRIOR, suspect, trustAfter, weighTable, type Seen, type Verdict } from './chipOdds.ts';
import { sameChips, unitsOf, type FoundStack, type Part, type ScanChip, type ScanColor } from './chipScan.ts';
import type { Look as Eye } from './eye.ts';
import { CERTAIN } from './liveCount.ts';
import { findStacks, lookClosely, MAX_LOOKS, PER_LOOK, ScanError, seeStacks, type AskFn, type FoundPhoto, type Photo, type ScanErrorCode } from './scanRun.ts';

/**
 * The photos of one counting round, and everything that happens to them.
 *
 * It lives outside React on purpose. Taking five photos is a minute's walk round the
 * table, and nobody should have to look at a phone while they are being counted. If the
 * queue belonged to the sheet, closing the sheet would throw the count away. So the photos
 * are taken, the phone goes back on the table, and the numbers arrive on their own.
 *
 * What happens, in this order:
 *  1. In the app the phone finds and counts the stacks itself, either while the camera is
 *     pointed at them (`takeCount`) or in a photo (`takeShot`). Without the app every photo
 *     is one question to Claude (where are the stacks?), a few at a time, while the next one
 *     is being taken, and the phone counts.
 *  2. When the last photo is in, all stacks are held against the money on the table
 *     (lib/chipOdds). Most evenings that is the end of it.
 *  3. If not, and only if Claude can be asked, Claude takes a closer look: four stacks to
 *     a question, the least certain ones first, and only until the table is settled.
 *     Otherwise the doubtful ones are shown to a person.
 */
export interface ShotRow extends Part {
  /** which stack of the photo it belongs to, from the left; -1 for one added by hand */
  stack: number;
  sure: boolean;
  /** what the phone counted (all chips of the stack) */
  phone: number | null;
  /** what Claude counted each time it looked closely */
  looks: number[];
  /** what the doubt is about */
  why?: 'number' | 'colors' | 'view';
  /** changed by a person */
  edited?: boolean;
  /** settled by the money on the table, not by looking */
  bySum?: boolean;
}

export interface Shot {
  /** `counting`: the phone is at it; `checking`: there are numbers, but Claude looks again */
  state: 'waiting' | 'finding' | 'counting' | 'checking' | 'done' | 'failed';
  stacks: number;
  rows: ShotRow[];
  /** per stack: where it stands and what has been seen of it; missing if the numbers came
      from somewhere else */
  found?: FoundStack[];
  seen?: Seen[];
  picture?: string;
  strips?: string[];
  error?: ScanErrorCode;
  /** when the photo was taken */
  at: number;
  /** somebody opened it and said it is right */
  checked?: boolean;
  /** not counted at all: what was left on the table when everybody else had been */
  rest?: boolean;
  /** the phone has found the stacks as well, nobody was asked */
  alone?: boolean;
}
export type Shots = Readonly<Record<string, Shot>>;

export interface HowToCount {
  /** Claude; null if the phone is on its own */
  ask: AskFn | null;
  /** the phone's own eye, where it has one: then Claude is only asked about what is left open */
  eye?: Eye;
  /** questions asked at the same time */
  parallel: number;
}

/** Who is being counted, with what, and what it should come to. */
export interface Round {
  ids: string[];
  chips: ScanChip[];
  /** chip points everybody holds together, if known */
  total: number | null;
  /** the last known stack of everybody, in chip points; 0 if there is none */
  before: number[];
  how: HowToCount | null;
}

/** what the round as a whole looks like */
export interface Standing {
  /** photos are still coming or being counted; Claude is looking at what is open; nothing
      more will happen by itself */
  phase: 'photos' | 'looking' | 'over';
  /** the counts add up to the money on the table */
  fits: boolean;
  /** stacks Claude is having a closer look at right now */
  looking: number;
  /** a closer look was not possible: the open stacks have to be checked by hand */
  trouble: ScanErrorCode | null;
  /** the sum is off, and this is where it could come from */
  suspect: string | null;
}

const STORE = 'chipstack.scan.round';
/** a round older than this is another night's */
const KEEP_MS = 2 * 3600_000;
/** nobody has taken a photo for so long: the missing players are not coming */
const IDLE_MS = 20_000;

let shots: Shots = read();
let standing: Standing = { phase: 'photos', fits: false, looking: 0, trouble: null, suspect: null };
let round: Round | null = null;
let verdict: Verdict | null = null;
/** the stacks the verdict is about, in its order */
let judged: { id: string; stack: number }[] = [];
/** no more photos are coming, although somebody is missing */
let closed = false;
let idle: ReturnType<typeof setTimeout> | undefined;
/** somebody is walking round the table with the camera open: that is not idle */
let held = false;
/** a result arrived from outside and wants to be looked at */
let calling = false;
let calls = 0;
const photos = new Map<string, Photo>();
const jobs = new Map<string, AbortController>();
const queue: { id: string; how: HowToCount }[] = [];
let running = 0;
/** closer looks under way, and the stacks in them */
const looks = new Set<{ ctl: AbortController; at: { id: string; stack: number; photo: Photo }[] }>();
/** how often a stack has been asked about, answered or not */
const tries = new Map<string, number>();
/** closer looks that failed in a row, and the break before the next one */
let failures = 0;
/** closer looks for the table as a whole, when no single stack was in doubt */
let extra = 0;
let pause: ReturnType<typeof setTimeout> | undefined;
let soon: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();

function read(): Shots {
  try {
    const saved = JSON.parse(localStorage.getItem(STORE) ?? 'null') as { at: number; v?: number; shots: Record<string, Shot> } | null;
    if (saved?.v === 2 && Date.now() - saved.at < KEEP_MS && saved.shots && typeof saved.shots === 'object') return saved.shots;
  } catch {
    /* nothing worth keeping */
  }
  return {};
}

function set(next: Shots) {
  shots = next;
  /* Android may throw the app out while the camera is open. The numbers are worth
     keeping, the pictures are not: they would fill the storage and nobody asked for
     photos of their table to be kept. */
  try {
    const done = Object.entries(shots).filter(([, s]) => hasNumbers(s));
    if (done.length) {
      localStorage.setItem(STORE, JSON.stringify({
        v: 2,
        at: Date.now(),
        shots: Object.fromEntries(done.map(([id, s]) => [id, { ...s, state: 'done', picture: undefined, strips: undefined }])),
      }));
    } else localStorage.removeItem(STORE);
  } catch {
    /* full or forbidden: the round simply does not survive a restart */
  }
  for (const l of listeners) l();
}
function stand(next: Partial<Standing>) {
  const now = { ...standing, ...next };
  if ((Object.keys(now) as (keyof Standing)[]).every((k) => now[k] === standing[k])) return;
  standing = now;
  for (const l of listeners) l();
}

const patch = (id: string, p: Partial<Shot>) => {
  if (shots[id]) set({ ...shots, [id]: { ...shots[id], ...p } });
};

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => { listeners.delete(l); };
};
export const useShots = () => useSyncExternalStore(subscribe, () => shots);
export const useStanding = () => useSyncExternalStore(subscribe, () => standing);
export const shotOf = (id: string): Shot | undefined => shots[id];
/** is there a photo of any of these players? */
export const hasShots = (ids: string[]) => ids.some((id) => shots[id]);
/** Runs `open` once for every result that came in from outside, even if it came first. */
export function useScanCall(open: () => void) {
  const n = useSyncExternalStore(subscribe, () => calls);
  useEffect(() => {
    if (!calling) return;
    calling = false;
    open();
    // only the arrival counts, not a new closure
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [n]);
}

/** there are numbers to show, even if one of them is still being looked at */
export const hasNumbers = (s?: Shot): s is Shot & { state: 'done' | 'checking' } => s?.state === 'done' || s?.state === 'checking';
/** nothing to show yet */
export const isBusy = (s?: Shot) => s?.state === 'waiting' || s?.state === 'finding' || s?.state === 'counting';
/** stacks a person should still look at */
export const openStacks = (s?: Shot) =>
  hasNumbers(s) && !s.checked ? new Set(s.rows.filter((r) => !r.sure && !r.edited).map((r) => r.stack)).size : 0;

/* --------------------------------------------------------------- the round -- */

/** The screen says who is at the table; from then on the round looks after itself. */
export function openRound(next: Round) {
  round = next;
  settle();
  plan();
}

/** The camera is open: however long the walk takes, more photos are coming. `over`: it has
    been closed for good, nobody else is going to be counted. */
export function holdRound(on: boolean, over = false) {
  held = on;
  if (on || !Object.keys(shots).length) return;
  if (over) closeRound();
  else wait();
}
function wait() {
  clearTimeout(idle);
  idle = setTimeout(() => {
    if (held || document.hidden) wait(); // hidden: the phone's own camera is on the screen
    else closeRound();
  }, IDLE_MS);
}

/** "That was everybody": whoever has no photo is not getting one. */
function closeRound() {
  if (closed) return;
  closed = true;
  settle();
  plan();
}

/** whose record it is: the phone counting where Claude has pointed, or all by itself */
const PHONE = 'phone';
const ALONE = 'alone';
const partsOf = (rows: Part[]): Part[] => rows.map((r) => ({ color: r.color, n: r.n }));
const settledBy = (rows: ShotRow[]): Seen => ({
  colors: [], guess: null, clear: true, steep: false, hidden: false, counts: [], looks: [], fixed: partsOf(rows),
});

const inColour = (colors: ScanColor[], tones?: number[][], p?: number): Known[] =>
  tones?.length === colors.length ? colors.map((color, i) => ({ color, tone: tones[i], ...(p ? { p } : {}) })) : [];
/** Chips whose colour is known in tonight's light: from the rounds before for certain, and
    those of this round that are hardly to be taken for anything else. */
export function coloursKnown(): Known[] {
  const before = remembered();
  const seen = Object.values(shots).flatMap((s) => s.seen ?? []);
  const clear = (known: Known[]) => seen.flatMap((o) => {
    const [best] = inThisLight(o.tints ?? [], o.tones, known);
    return best && best.p >= CERTAIN ? inColour(best.colors, o.tones, best.p) : [];
  });
  // twice: what has become clear only by comparing helps with the next one as well
  return [...before, ...clear([...before, ...clear(before)])];
}

/** Weigh everything that is known by now and write down what it comes to. */
function settle() {
  if (!round) return;
  const { ids, chips, before } = round;
  const known = ids.filter((id) => hasNumbers(shots[id]));
  const seen: Seen[] = [];
  judged = [];
  const light = coloursKnown();
  for (const id of known) {
    const s = shots[id];
    const own = s.checked ? null : s.seen;
    own?.forEach((o, stack) => {
      const rows = s.rows.filter((r) => r.stack === stack);
      const tints = inThisLight(o.tints ?? [], o.tones, light);
      seen.push(rows.some((r) => r.edited) ? settledBy(rows) : tints.length ? { ...o, tints, colors: tints[0].colors } : o);
      judged.push({ id, stack });
    });
    const rest = own ? s.rows.filter((r) => r.stack < 0) : s.rows;
    if (rest.length) {
      seen.push(settledBy(rest));
      judged.push({ id, stack: -1 });
    }
  }
  if (!seen.length) {
    verdict = null;
    stand({ fits: false, suspect: null });
    return;
  }

  /* What should these stacks come to? All of the money if everybody is in the photos. If
     somebody was left out on purpose, what they had last time is taken off, which is worth
     a try after a big pot between two players but proves nothing if it does not fit. */
  const missing = ids.map((id, i) => ({ id, i })).filter(({ id }) => !known.includes(id));
  let total: { units: number; trust: number } | null = null;
  if (round.total !== null && !missing.length) total = { units: round.total, trust: 0.9 };
  else if (round.total !== null && closed && missing.every(({ id, i }) => !isBusy(shots[id]) && before[i] > 0)) {
    total = { units: round.total - missing.reduce((sum, { i }) => sum + before[i], 0), trust: 0.6 };
  }
  const alone = !!round.how?.eye;
  const score = phoneScore(alone);
  verdict = weighTable(seen, chips, total, trustAfter(score?.hit ?? 0, (score?.n ?? 0) - (score?.hit ?? 0), alone ? LIVE_PRIOR : undefined));

  const next: Record<string, Shot> = { ...shots };
  let changed = false;
  judged.forEach(({ id, stack }, k) => {
    if (seen[k].fixed) return;
    const v = verdict!.stacks[k];
    const o = seen[k];
    const sure = isSure(v, verdict!, alone);
    const colors = v.other[0] && v.other[0].parts.reduce((n, p) => n + p.n, 0) === v.parts.reduce((n, p) => n + p.n, 0);
    const rows: ShotRow[] = v.parts.map((p) => ({
      ...p,
      stack,
      sure,
      phone: o.counts[0]?.n ?? null,
      looks: o.looks.map((l) => l.n),
      ...(sure ? {} : { why: o.hidden || colors ? ('colors' as const) : !o.clear || !o.counts.length ? ('view' as const) : ('number' as const) }),
      ...(sure && verdict!.fits && v.own < 0.6 ? { bySum: true } : {}),
    }));
    const old = next[id].rows.filter((r) => r.stack === stack);
    if (JSON.stringify(old) === JSON.stringify(rows)) return;
    changed = true;
    next[id] = { ...next[id], rows: [...next[id].rows.filter((r) => r.stack !== stack && r.stack >= 0), ...rows, ...next[id].rows.filter((r) => r.stack < 0)].sort((a, b) => (a.stack < 0 ? 1 : b.stack < 0 ? -1 : a.stack - b.stack)) };
  });
  if (changed) set(next);
  const parts = verdict.stacks.map((v) => v.parts);
  // right to the cent with everybody in it: from now on these colours are known
  if (verdict.fits && total?.trust === 0.9 && isDone(verdict)) {
    remember(judged.flatMap(({ id, stack }, k) => inColour(parts[k].map((p) => p.color), shots[id].seen?.[stack]?.tones)));
  }
  const odd = total && !verdict.fits
    ? suspect(seen, parts, chips, total.units - parts.reduce((sum, p) => sum + unitsOf(p, chips), 0))
    : null;
  stand({ fits: verdict.fits, suspect: odd === null ? null : judged[odd].id });
}

const name = (id: string, stack: number) => `${id}/${stack}`;

/** Is there anything left that only a closer look can settle? Then have it, if it is time. */
function plan() {
  const how = round?.how;
  const ask = how?.ask;
  // photos first, they may settle everything: also the one that has to be taken again
  const photosFirst = queue.length > 0 || running > 0 || (!!round && !!how && !closed && !round.ids.every((id) => hasNumbers(shots[id])));
  if (round && how && ask && verdict && !photosFirst && !standing.trouble && !pause && !isDone(verdict)) {
    const v = verdict;
    const under = new Set([...looks].flatMap((l) => l.at.map((a) => name(a.id, a.stack))));
    const open = judged
      .map((j, k) => ({ ...j, v: v.stacks[k] }))
      .filter(({ id, stack }) => {
        const s = shots[id];
        return stack >= 0 && !!s?.found?.[stack] && !s.checked && photos.has(id) && !under.has(name(id, stack))
          && (tries.get(name(id, stack)) ?? 0) < MAX_LOOKS && !s.rows.some((r) => r.stack === stack && r.edited);
      })
      .sort((a, b) => a.v.p - b.v.p);
    let todo = open.filter((o) => !isSure(o.v, v));
    // everything is sure on its own, only not quite all of it together: the weakest four, twice at most
    if (!todo.length && !looks.size && extra < 2) {
      todo = open.filter((o) => o.v.p < 0.99).slice(0, PER_LOOK);
      extra++;
    }
    // with the money on their side, what one look says may settle all the others
    for (let free = (v.fits ? 1 : how.parallel) - looks.size; todo.length && free > 0; free--) look(todo.splice(0, PER_LOOK), ask);
  }
  stand({ phase: photosFirst ? 'photos' : looks.size || pause ? 'looking' : 'over' });
}

function look(stacks: { id: string; stack: number }[], ask: AskFn) {
  const at = stacks.map(({ id, stack }) => ({ id, stack, photo: photos.get(id)! }));
  const job = { ctl: new AbortController(), at };
  looks.add(job);
  mark();
  lookClosely(
    at.map((a) => ({ photo: a.photo, found: shots[a.id].found![a.stack], turn: tries.get(name(a.id, a.stack)) ?? 0 })),
    round!.chips.map((c) => c.color), ask, job.ctl.signal,
  )
    .then((answers) => {
      failures = 0;
      const next: Record<string, Shot> = { ...shots };
      at.forEach((a, i) => {
        // a photo taken again in the meantime: this answer is about the old one
        if (photos.get(a.id) !== a.photo || !next[a.id]?.seen) return;
        tries.set(name(a.id, a.stack), (tries.get(name(a.id, a.stack)) ?? 0) + 1);
        const answer = answers[i];
        if (!answer) return;
        next[a.id] = { ...next[a.id], seen: next[a.id].seen!.map((s, k) => (k === a.stack ? { ...s, looks: [...s.looks, answer] } : s)) };
      });
      shots = next;
    })
    .catch((e: unknown) => {
      const code = e instanceof ScanError ? e.code : 'answer';
      if (code === 'stopped' || job.ctl.signal.aborted) return;
      failures++;
      // once more by itself; after that the person has to decide
      if (failures < 2 && (code === 'busy' || code === 'answer' || code === 'offline')) {
        pause = setTimeout(() => { pause = undefined; settle(); plan(); }, 3000);
      } else stand({ trouble: code });
    })
    .finally(() => {
      looks.delete(job);
      mark();
      settle();
      plan();
    });
}

/** Which photos have a stack that is being looked at? */
function mark() {
  const under = new Set([...looks].flatMap((l) => l.at.map((a) => a.id)));
  const next: Record<string, Shot> = { ...shots };
  for (const [id, s] of Object.entries(next)) {
    const state = under.has(id) ? 'checking' : 'done';
    if (hasNumbers(s) && s.state !== state) next[id] = { ...s, state };
  }
  set(next);
  stand({ looking: [...looks].reduce((n, l) => n + l.at.length, 0) });
}

/** The connection is back, or the limit has been reset. */
export function lookAgain() {
  failures = 0;
  stand({ trouble: null });
  settle();
  plan();
}

/* -------------------------------------------------------------- the photos -- */

function pump() {
  // the phone's own eye looks at one picture at a time
  while (queue.length && running < (queue[0].how.eye ? 1 : queue[0].how.parallel)) {
    const { id, how } = queue.shift()!;
    const photo = photos.get(id);
    if (!photo || !shots[id] || !round) continue;
    const ctl = new AbortController();
    jobs.set(id, ctl);
    running++;
    /** a photo taken again while this one was being counted: this one is over */
    const mine = () => jobs.get(id) === ctl;
    patch(id, { state: 'finding' });
    const colors = round.chips.map((c) => c.color);
    (how.eye
      ? seeStacks(photo, round.chips, how.eye)
      : findStacks(photo, colors, how.ask!, {
          signal: ctl.signal,
          onFound: (stacks) => { if (mine()) patch(id, { state: 'counting', stacks }); },
        }))
      .then((r) => { if (mine()) patch(id, { ...counted(r.stacks), alone: !!how.eye, picture: r.picture, strips: r.strips }); })
      .catch((e: unknown) => {
        if (mine()) patch(id, { state: 'failed', error: e instanceof ScanError ? e.code : 'answer' });
      })
      .finally(() => {
        if (mine()) jobs.delete(id);
        running--;
        pump();
        settle();
        plan();
      });
  }
}

/** What a photo says about its stacks; a first line for every one, settle() puts the right numbers in. */
const counted = (stacks: FoundPhoto['stacks']): Pick<Shot, 'state' | 'stacks' | 'found' | 'seen' | 'rows'> => ({
  state: 'done',
  stacks: stacks.length,
  found: stacks.map((s) => s.found),
  seen: stacks.map((s) => s.seen),
  rows: stacks.map(({ seen: s }, stack) => ({ color: s.colors[0], n: s.counts[0]?.n ?? s.guess ?? 0, stack, sure: false, phone: s.counts[0]?.n ?? null, looks: [] })),
});

const forget = (id: string) => {
  jobs.get(id)?.abort();
  jobs.delete(id);
  photos.delete(id);
  const waiting = queue.findIndex((q) => q.id === id);
  if (waiting >= 0) queue.splice(waiting, 1);
  for (const k of tries.keys()) if (k.startsWith(`${id}/`)) tries.delete(k);
};

/** A photo was taken: put it in the queue, in place of an older one of the same player. */
export function takeShot(id: string, photo: Photo, how: HowToCount) {
  forget(id);
  photos.set(id, photo);
  closed = false;
  wait();
  failures = 0;
  stand({ trouble: null, phase: 'photos' });
  set({ ...shots, [id]: { state: 'waiting', stacks: 0, rows: [], at: Date.now() } });
  queue.push({ id, how });
  pump();
}

/** Stacks that were counted with the camera pointed at them (lib/liveCount). */
export function takeCount(id: string, stacks: FoundPhoto['stacks']) {
  forget(id);
  closed = false;
  wait();
  set({ ...shots, [id]: { ...counted(stacks), alone: true, at: Date.now() } });
  settle();
  plan();
}
/** The last one does not have to be counted: the rest of the table is theirs, if somebody
    says so. */
export function takeRest(id: string, parts: Part[]) {
  forget(id);
  set({ ...shots, [id]: {
    state: 'done', stacks: 0, checked: true, rest: true, at: Date.now(),
    rows: parts.map((p) => ({ ...p, stack: -1, sure: true, phone: null, looks: [] })),
  } });
  settle();
  plan();
}
/** ...and a picture of them, which takes a moment longer than the count. */
export function addPicture(id: string, at: number, photo: Photo, p: Pick<FoundPhoto, 'picture' | 'strips'> & { found: FoundStack[] }) {
  // counted again in the meantime, or a different number of stacks: this is not their picture
  if (shots[id]?.at !== at || shots[id].found?.length !== p.found.length) return;
  photos.set(id, photo);
  patch(id, p);
}

/** the same photo once more — for a lost connection, not for a bad picture */
export const canRetry = (id: string) =>
  photos.has(id) && shots[id]?.state === 'failed' && !['picture', 'nostack'].includes(shots[id].error ?? '');
export function retryShot(id: string, how: HowToCount) {
  const photo = photos.get(id);
  if (photo) takeShot(id, photo, how);
}

export function editRow(id: string, i: number, to: { n?: number; color?: ScanColor }) {
  const s = shots[id];
  const row = s?.rows[i];
  if (!row) return;
  patch(id, {
    rows: s.rows.map((r, k) => {
      if (k === i) return { ...r, ...to, n: Math.min(999, Math.max(0, to.n ?? r.n)), edited: true, bySum: false };
      // the other colour of the same stack: it was on the screen, and it was left as it is
      return r.stack >= 0 && r.stack === row.stack ? { ...r, edited: true } : r;
    }),
  });
  rethink();
}
/** Is there a stack of this player whose number is clear, and only the light leaves it open
    whether its chips are the red ones or the orange ones? That is one tap for whoever is
    standing in front of it. */
export function colourQuestion(id: string): { row: number; stack: number; colors: ScanColor[] } | null {
  const s = shots[id];
  if (!hasNumbers(s) || s.checked) return null;
  const light = coloursKnown();
  for (const [stack, o] of (s.seen ?? []).entries()) {
    const first = s.rows.findIndex((r) => r.stack === stack);
    const rows = s.rows.filter((r) => r.stack === stack);
    if (first < 0 || rows.some((r) => r.sure || r.edited) || (o.counts[0]?.p ?? 0) < 0.9) continue;
    const [a, b] = inThisLight(o.tints ?? [], o.tones, light).filter((l) => l.colors.length === rows.length);
    const apart = a && b ? a.colors.map((c, i) => (c === b.colors[i] ? -1 : i)).filter((i) => i >= 0) : [];
    if (apart.length === 1) return { row: first + apart[0], stack, colors: [a.colors[apart[0]], b!.colors[apart[0]]] };
  }
  return null;
}
/** Somebody has said which. That holds for the rest of the evening. */
export function answerColour(id: string, { row, stack }: { row: number; stack: number }, color: ScanColor) {
  const s = shots[id];
  if (!s?.rows[row]) return;
  const tone = s.seen?.[stack]?.tones?.[row - s.rows.findIndex((r) => r.stack === stack)];
  if (tone) remember([{ color, tone }]);
  editRow(id, row, { color });
}
export function addRow(id: string, color: ScanColor) {
  const s = shots[id];
  if (!s) return;
  patch(id, { rows: [...s.rows, { color, n: 1, sure: true, phone: null, looks: [], stack: -1, edited: true }] });
  rethink();
}
/* Somebody is tapping + and −: the sum on the screen follows at once, what that means for
   the other stacks can wait until the finger rests. */
function rethink() {
  clearTimeout(soon);
  soon = setTimeout(() => { settle(); plan(); }, 250);
}
export function checkShot(id: string) {
  patch(id, { checked: true });
  settle();
  plan();
}

/** Numbers that were counted somewhere else (the page in Claude) and came back as a link. */
export function receiveShots(back: { id: string; stacks: Part[] }[]) {
  clearShots();
  calls++;
  calling = true;
  set(Object.fromEntries(back.map(({ id, stacks }) => [id, {
    state: 'done' as const,
    stacks: stacks.length,
    rows: stacks.map((s, i) => ({ ...s, sure: true, phone: null, looks: [], stack: i })),
    at: Date.now(),
    checked: true,
  }])));
}

/** Forget a round nobody finished: the next one starts with an empty table. */
export function dropOldShots(ms: number) {
  const last = Math.max(0, ...Object.values(shots).map((s) => s.at));
  if (last && Date.now() - last > ms) clearShots();
}

/** These are in the table now. The others may still be being counted, and go on. */
export function dropShots(ids: string[]) {
  const next: Record<string, Shot> = { ...shots };
  for (const id of ids) {
    forget(id);
    delete next[id];
  }
  set(next);
  if (!Object.keys(next).length) clearShots();
}

export function clearShots() {
  queue.length = 0;
  for (const c of jobs.values()) c.abort();
  for (const l of looks) l.ctl.abort();
  jobs.clear();
  photos.clear();
  tries.clear();
  clearTimeout(idle);
  clearTimeout(pause);
  clearTimeout(soon);
  pause = undefined;
  closed = false;
  extra = 0;
  verdict = null;
  stand({ phase: 'photos', fits: false, trouble: null, suspect: null });
  set({});
}

/** The photo itself, as long as it is still here. */
export const photoOf = (id: string): Photo | undefined => photos.get(id);

/* ------------------------------------------------------ how often it is right -- */

/**
 * The only honest answer to "how good is it with OUR chips?" is to keep score.
 *
 * Only counts that were proved go in: the whole table added up to the cent, or somebody
 * opened the photo and confirmed it. A number nobody checked would always look right. The
 * phone's own score is more than a statistic: it decides how much Claude has to look at
 * next time (chipOdds, `trustAfter`).
 */
export interface Score {
  by: string;
  /** stacks counted, exactly right, at most one chip off */
  n: number;
  hit: number;
  near: number;
}
const SCORE = 'chipstack.scan.score';

export function loadScores(): Score[] {
  try {
    const s = JSON.parse(localStorage.getItem(SCORE) ?? '[]') as Score[];
    return Array.isArray(s) ? s.filter((x) => x && typeof x.by === 'string' && x.n > 0) : [];
  } catch {
    return [];
  }
}
export const phoneScore = (alone = false) => loadScores().find((s) => s.by === (alone ? ALONE : PHONE));

/** What everybody said about a stack and what it turned out to be, stack by stack. */
export function compare(shot: Shot): { phone: Part[] | null; p: number; guess: number | null; looks: Part[][]; real: Part[] }[] {
  return (shot.seen ?? []).map((s, i) => {
    const first = s.counts[0];
    return {
      phone: first ? s.colors.map((color, k) => ({ color, n: first.runs[k] ?? 0 })) : null,
      p: first?.p ?? 0,
      guess: s.guess,
      looks: s.looks.map((l) => (l.parts.length ? l.parts : [{ color: s.colors[0], n: l.n }])),
      real: partsOf(shot.rows.filter((r) => r.stack === i)),
    };
  });
}

/** `by`: who had the closer looks. */
export function keepScore(by: string, shot: Shot) {
  const chips = (parts: Part[]) => parts.reduce((n, p) => n + p.n, 0);
  const all = loadScores();
  const add = (who: string, said: Part[], real: Part[]) => {
    let s = all.find((x) => x.by === who);
    if (!s) all.push(s = { by: who, n: 0, hit: 0, near: 0 });
    s.n++;
    if (sameChips(said, real)) s.hit++;
    if (Math.abs(chips(said) - chips(real)) <= 1) s.near++;
  };
  for (const { phone, looks: said, real } of compare(shot)) {
    if (phone) add(shot.alone ? ALONE : PHONE, phone, real);
    for (const l of said) add(by, l, real);
  }
  try {
    localStorage.setItem(SCORE, JSON.stringify(all));
  } catch {
    /* a statistic, not a ledger */
  }
}

/** 95 % confidence interval of a hit rate (Wilson), as whole per cent */
export function wilson(hit: number, n: number): [number, number] {
  const z = 1.96;
  const p = hit / n;
  const d = 1 + (z * z) / n;
  const mid = p + (z * z) / 2 / n;
  const half = z * Math.sqrt((p * (1 - p)) / n + (z * z) / 4 / n / n);
  return [Math.round(Math.max(0, (mid - half) / d) * 100), Math.round(Math.min(1, (mid + half) / d) * 100)];
}
