import { useSyncExternalStore } from 'react';
import { remember, remembered } from './chipLight.ts';
import type { Known } from './chipNames.ts';
import { isDone, isSure, readPicture, suspect, trustAfter, weighTable, type Seen, type Verdict, type Ways } from './chipOdds.ts';
import { SCAN_COLORS, sameChips, unitsOf, type FoundStack, type Part, type ScanChip, type ScanColor } from './chipScan.ts';
import type { Look as Eye } from './eye.ts';
import { ScanError, seeStacks, type Photo, type Pictures, type ScanErrorCode } from './scanRun.ts';

/**
 * The stacks of one counting round, and everything that happens to them.
 *
 * It lives outside React on purpose: a round is a walk round the table, and closing the
 * sheet in the middle of it must not throw the count away.
 *
 * What happens, in this order:
 *  1. The phone looks at a player's stacks, either while the camera is pointed at them
 *     (`takeCount`, when the button is pressed) or in a photo (`takeShot`).
 *  2. All stacks are held against each other, because they stand in the same light
 *     (lib/chipNames), and against the money on the table (lib/chipOdds).
 *  3. What is still open is one question to whoever is standing there (`questionOf`): which
 *     colour are these chips, or: twelve or thirteen? The answer holds for the rest of the evening.
 */
export interface ShotRow extends Part {
  /** which stack of the photo it belongs to, from the left; -1 for one added by hand */
  stack: number;
  sure: boolean;
  /** how many chips the phone has counted in the whole stack */
  phone: number | null;
  /** what the doubt is about */
  why?: 'number' | 'colors' | 'view';
  /** changed by a person */
  edited?: boolean;
  /** settled by the money on the table, not by looking */
  bySum?: boolean;
}
/** what somebody has said about a stack */
interface Told {
  stack: number;
  n?: number;
  chips?: number[];
  color?: ScanColor;
}

export interface Shot {
  state: 'waiting' | 'counting' | 'done' | 'failed';
  stacks: number;
  /** one per stack and colour */
  rows: ShotRow[];
  /** per stack: where it stands, what has been seen of it, and every chip from top to bottom */
  found?: FoundStack[];
  seen?: Seen[];
  lines?: ScanColor[][];
  told?: Told[];
  picture?: string;
  strips?: string[];
  error?: ScanErrorCode;
  /** when it was counted */
  at: number;
  /** somebody opened it and said it is right */
  checked?: boolean;
  /** not counted at all: what was left on the table when everybody else had been */
  rest?: boolean;
}
export type Shots = Readonly<Record<string, Shot>>;

/** Who is being counted, and what it should come to. */
export interface Round {
  ids: string[];
  chips: ScanChip[];
  /** chip points everybody holds together, if known */
  total: number | null;
  /** the last known stack of everybody, in chip points; 0 if there is none */
  before: number[];
}

/** what the round as a whole looks like */
export interface Standing {
  /** more players are coming; or nothing more will happen by itself */
  phase: 'photos' | 'over';
  /** the counts add up to the money on the table */
  fits: boolean;
  /** the sum is off, and this is where it could come from */
  suspect: string | null;
}

const STORE = 'chipstack.scan.round';
/** another format than before: the colours of single chips */
const FORMAT = 3;
/** a round older than this is another night's */
const KEEP_MS = 2 * 3600_000;
/** nobody has been counted for so long: the missing players are not coming */
const IDLE_MS = 20_000;

let shots: Shots = read();
let standing: Standing = { phase: 'photos', fits: false, suspect: null };
let round: Round | null = null;
/** everything the stacks of every player could be, as they were weighed last */
let ways = new Map<string, Ways[]>();
/** chips of this round that are hardly to be taken for anything else */
let light: Known[] = [];
/** no more players are coming, although somebody is missing */
let closed = false;
let idle: ReturnType<typeof setTimeout> | undefined;
/** somebody is walking round the table with the camera open: that is not idle */
let held = false;
const photos = new Map<string, Photo>();
const queue: { id: string; eye: Eye }[] = [];
let running = false;
let soon: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();

function read(): Shots {
  try {
    const saved = JSON.parse(localStorage.getItem(STORE) ?? 'null') as { at: number; v?: number; shots: Record<string, Shot> } | null;
    if (saved?.v === FORMAT && Date.now() - saved.at < KEEP_MS && saved.shots && typeof saved.shots === 'object') return saved.shots;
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
        v: FORMAT,
        at: Date.now(),
        shots: Object.fromEntries(done.map(([id, s]) => [id, { ...s, picture: undefined, strips: undefined }])),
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
/** has any of these players been counted, or is about to be? */
export const hasShots = (ids: string[]) => ids.some((id) => shots[id]);

/** there are numbers to show */
export const hasNumbers = (s?: Shot): s is Shot & { state: 'done' } => s?.state === 'done';
/** nothing to show yet */
export const isBusy = (s?: Shot) => s?.state === 'waiting' || s?.state === 'counting';
/** stacks a person should still look at */
export const openStacks = (s?: Shot) =>
  hasNumbers(s) && !s.checked ? new Set(s.rows.filter((r) => !r.sure && !r.edited).map((r) => r.stack)).size : 0;

/* --------------------------------------------------------------- the round -- */

/** The screen says who is at the table; from then on the round looks after itself. */
export function openRound(next: Round) {
  round = next;
  settle();
}

/** The camera is open: however long the walk takes, more players are coming. `over`: it has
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

/** "That was everybody": whoever has not been counted is not going to be. */
function closeRound() {
  if (closed) return;
  closed = true;
  settle();
}

const partsOf = (rows: Part[]): Part[] => rows.map((r) => ({ color: r.color, n: r.n }));
const settledBy = (rows: ShotRow[]): Ways => ({ list: [], clear: true, steep: false, fixed: partsOf(rows) });

/** The chips of these stacks that are certain, one entry for every colour of every stack. */
function certain(own: Seen[], lines: { line: ScanColor[]; each: number[] }[], p: number): Known[] {
  return own.flatMap((s, k) => {
    const { line, each } = lines[k];
    const paint = s.counts.find((c) => c.n === line.length)?.paint;
    if (!paint) return [];
    return [...new Set(line)].flatMap((color) => {
      const those = line.flatMap((c, i) => (c === color && each[i] >= p ? [i] : []));
      if (!those.length) return [];
      return [{
        color,
        paint: [0, 1, 2].map((c) => Math.round(those.reduce((sum, i) => sum + paint[i][c], 0) / those.length)),
        p: Math.min(...those.map((i) => each[i])),
      }];
    });
  });
}
/** sure enough of a colour to hold others against it */
const CERTAIN = 0.95;
/** Chips whose colour is known in tonight's light: from the rounds before and from what
    somebody has said, and those of this round that are hardly to be taken for anything else. */
export const coloursKnown = (): Known[] => [...remembered(), ...light];

/** Everything a stack could be, less what somebody has ruled out. */
function heed(list: Ways['list'], told: Told[]): Ways['list'] {
  let left = list;
  for (const t of told) {
    if (t.n !== undefined) {
      const said = left.filter((w) => w.n === t.n);
      if (said.length) left = said.map((w) => ({ ...w, count: 1 }));
    }
    if (t.color && t.chips) {
      // the same chips are other ones in a line that is longer or shorter
      const said = left.filter((w) => t.chips!.every((i) => w.line[i] === t.color));
      const sum = (n: number) => said.reduce((s, w) => s + (w.n === n ? w.colours : 0), 0);
      if (said.length) left = said.map((w) => ({ ...w, colours: Math.min(1, w.colours / Math.max(0.02, sum(w.n))) }));
    }
  }
  return left;
}

/** Weigh everything that is known by now and write down what it comes to. */
function settle() {
  if (!round) return;
  const { ids, chips, before } = round;
  const known = ids.filter((id) => hasNumbers(shots[id]));
  const own = known.filter((id) => !shots[id].checked && shots[id].seen?.length);

  /* The colours first. Every picture on its own, then once more with what has become clear in
     the others: somebody with only two colours in front of them is helped by the rest. */
  const clear = new Map<string, Known[]>();
  ways = new Map();
  for (const again of own.length > 1 ? [false, true] : [false]) {
    for (const id of own) {
      const others = again ? own.flatMap((o) => (o === id ? [] : clear.get(o) ?? [])) : [];
      const p = readPicture(shots[id].seen!, chips, [...remembered(), ...others]);
      ways.set(id, p.ways.map((w, k) => ({ ...w, list: heed(w.list, (shots[id].told ?? []).filter((t) => t.stack === k)) })));
      if (!again) clear.set(id, certain(shots[id].seen!, p.named.map((n) => ({ line: n.lines[0]?.colors ?? [], each: n.each })), CERTAIN));
    }
  }
  light = own.flatMap((id) => clear.get(id) ?? []);

  const seen: Ways[] = [];
  /** the stacks the verdict is about, in its order */
  const judged: { id: string; stack: number }[] = [];
  for (const id of known) {
    const s = shots[id];
    ways.get(id)?.forEach((w, stack) => {
      const rows = s.rows.filter((r) => r.stack === stack);
      seen.push(rows.some((r) => r.edited) ? settledBy(rows) : w);
      judged.push({ id, stack });
    });
    const rest = ways.has(id) ? s.rows.filter((r) => r.stack < 0) : s.rows;
    if (rest.length) {
      seen.push(settledBy(rest));
      judged.push({ id, stack: -1 });
    }
  }
  if (!seen.length) {
    stand({ phase: phaseNow(), fits: false, suspect: null });
    return;
  }

  /* What should these stacks come to? All of the money if everybody has been counted. If
     somebody was left out on purpose, what they had last time is taken off, which is worth
     a try after a big pot between two players but proves nothing if it does not fit. */
  const missing = ids.map((id, i) => ({ id, i })).filter(({ id }) => !known.includes(id));
  let total: { units: number; trust: number } | null = null;
  if (round.total !== null && !missing.length) total = { units: round.total, trust: 0.9 };
  else if (round.total !== null && closed && missing.every(({ id, i }) => !isBusy(shots[id]) && before[i] > 0)) {
    total = { units: round.total - missing.reduce((sum, { i }) => sum + before[i], 0), trust: 0.6 };
  }
  const score = phoneScore();
  const verdict: Verdict = weighTable(seen, chips, total, trustAfter(score?.hit ?? 0, (score?.n ?? 0) - (score?.hit ?? 0)));

  const next: Record<string, Shot> = { ...shots };
  let changed = false;
  judged.forEach(({ id, stack }, k) => {
    if (seen[k].fixed) return;
    const v = verdict.stacks[k];
    const sure = isSure(v, verdict);
    const best = seen[k].list.find((w) => sameParts(w.parts, v.parts));
    const other = v.other[0] && v.other[0].parts.reduce((n, p) => n + p.n, 0) === v.parts.reduce((n, p) => n + p.n, 0);
    const rows: ShotRow[] = v.parts.map((p) => ({
      ...p,
      stack,
      sure,
      phone: seen[k].list[0]?.n ?? null,
      ...(sure ? {} : { why: !seen[k].clear || !seen[k].list.length ? ('view' as const) : other ? ('colors' as const) : ('number' as const) }),
      ...(sure && verdict.fits && v.own < 0.6 ? { bySum: true } : {}),
    }));
    const lines = [...(next[id].lines ?? [])];
    lines[stack] = best?.line ?? [];
    const old = next[id].rows.filter((r) => r.stack === stack);
    if (JSON.stringify(old) === JSON.stringify(rows) && next[id].lines?.[stack]?.join() === lines[stack].join()) return;
    changed = true;
    const others = next[id].rows.filter((r) => r.stack !== stack);
    next[id] = { ...next[id], lines, rows: [...others, ...rows].sort((a, b) => (a.stack < 0 ? 1 : b.stack < 0 ? -1 : a.stack - b.stack)) };
  });
  if (changed) set(next);
  // right to the cent with everybody in it: from now on these colours are known
  if (verdict.fits && total?.trust === 0.9 && isDone(verdict)) {
    remember(own.flatMap((id) => certain(shots[id].seen!, (shots[id].lines ?? []).map((line) => ({ line, each: line.map(() => 0.98) })), 0)));
  }
  const parts = verdict.stacks.map((v) => v.parts);
  const odd = total && !verdict.fits
    ? suspect(seen, parts, chips, total.units - parts.reduce((sum, p) => sum + unitsOf(p, chips), 0))
    : null;
  stand({ phase: phaseNow(), fits: verdict.fits, suspect: odd === null ? null : judged[odd].id });
}
const sameParts = (a: Part[], b: Part[]) => a.length === b.length && a.every((p, i) => p.color === b[i].color && p.n === b[i].n);
const phaseNow = (): Standing['phase'] => (queue.length || running || !round || (!closed && !round.ids.every((id) => hasNumbers(shots[id]))) ? 'photos' : 'over');

/* ------------------------------------------------------------- one question -- */

/** What is still open about a stack, as a question that one tap answers. */
export type Question = { id: string; stack: number } & (
  /** these chips, counted from the top: which of these colours are they? */
  | { about: 'colour'; chips: number[]; colors: ScanColor[] }
  /** how many chips are they? */
  | { about: 'number'; numbers: number[] }
);
/** The first thing that is open about this player's stacks, if a tap can settle it. */
export function questionOf(id: string): Question | null {
  const s = shots[id];
  if (!hasNumbers(s) || s.checked) return null;
  for (const [stack, w] of (ways.get(id) ?? []).entries()) {
    const rows = s.rows.filter((r) => r.stack === stack);
    if (!rows.length || rows.some((r) => r.sure || r.edited) || !w.list.length) continue;
    const said = [...w.list].sort((a, b) => b.count * b.colours - a.count * a.colours);
    const best = said.find((x) => sameParts(x.parts, partsOf(rows))) ?? said[0];
    /** how likely it is not to be this number, and not to be these colours */
    const number = 1 - said.reduce((sum, x) => sum + (x.n === best.n ? x.count * x.colours : 0), 0) / Math.max(1e-9, said.reduce((sum, x) => sum + x.count * x.colours, 0));
    const others = said.filter((x) => x.n === best.n && x !== best);
    const colour = others.reduce((sum, x) => sum + x.colours, 0);
    if (number > colour && number > 0.03) {
      const numbers = [...new Set(said.map((x) => x.n))].filter((n) => n !== best.n).slice(0, 2);
      return { id, stack, about: 'number', numbers: [best.n, ...numbers].sort((a, b) => a - b) };
    }
    if (!others.length) continue;
    // the chips that are something else in the next best line; if there are several kinds, one at a time
    const first = best.line.findIndex((c, i) => c !== others[0].line[i]);
    const [a, b] = [best.line[first], others[0].line[first]];
    const chips = best.line.flatMap((c, i) => (c === a && others[0].line[i] === b ? [i] : []));
    const third = others.slice(1).map((x) => x.line[first]).find((c) => c !== a && c !== b);
    return { id, stack, about: 'colour', chips, colors: third ? [a, b, third] : [a, b] };
  }
  return null;
}
const tell = (id: string, what: Told) => {
  patch(id, { told: [...(shots[id]?.told ?? []), what] });
  settle();
};
/** Somebody has said which. That holds for every chip that looks like it, all evening. */
export function answerColour(q: Question, color: ScanColor) {
  if (q.about !== 'colour') return;
  const s = shots[q.id];
  const paint = s?.seen?.[q.stack]?.counts.find((c) => c.n === s.lines?.[q.stack]?.length)?.paint;
  // from the darkest of them to the brightest: the next ones may stand in either light
  const those = q.chips.flatMap((i) => (paint?.[i] ? [paint[i].map(Math.round)] : [])).sort((a, b) => a[0] + a[1] + a[2] - b[0] - b[1] - b[2]);
  if (those.length) remember([...new Set([0, 1, 2, 3, 4, 5].map((i) => Math.round((i / 5) * (those.length - 1))))].map((i) => ({ color, paint: those[i] })));
  tell(q.id, { stack: q.stack, chips: q.chips, color });
}
export function answerNumber(q: Question, n: number) {
  if (q.about === 'number') tell(q.id, { stack: q.stack, n });
}

/* -------------------------------------------------------------- the counts -- */

/** What was seen; settle() puts the right numbers in. */
const counted = (stacks: { found: FoundStack; seen: Seen }[]): Pick<Shot, 'state' | 'stacks' | 'found' | 'seen' | 'rows' | 'lines'> => ({
  state: 'done',
  stacks: stacks.length,
  found: stacks.map((s) => s.found),
  seen: stacks.map((s) => s.seen),
  rows: [],
  lines: [],
});

const forget = (id: string) => {
  photos.delete(id);
  const waiting = queue.findIndex((q) => q.id === id);
  if (waiting >= 0) queue.splice(waiting, 1);
};

/** Stacks that were counted with the camera pointed at them, when the button was pressed. */
export function takeCount(id: string, stacks: { found: FoundStack; seen: Seen }[]) {
  forget(id);
  closed = false;
  wait();
  set({ ...shots, [id]: { ...counted(stacks), at: Date.now() } });
  settle();
}
/** ...and a picture of them, which takes a moment longer than the count. */
export function addPicture(id: string, at: number, photo: Photo, p: Pictures & { found: FoundStack[] }) {
  // counted again in the meantime, or a different number of stacks: this is not their picture
  if (shots[id]?.at !== at || shots[id].found?.length !== p.found.length) return;
  photos.set(id, photo);
  patch(id, p);
}
/** The last one does not have to be counted: the rest of the table is theirs, if somebody
    says so. */
export function takeRest(id: string, parts: Part[]) {
  forget(id);
  set({ ...shots, [id]: {
    state: 'done', stacks: 0, checked: true, rest: true, at: Date.now(),
    rows: parts.map((p) => ({ ...p, stack: -1, sure: true, phone: null })),
  } });
  settle();
}

/** A photo from the phone's own camera app, or out of the gallery. */
export function takeShot(id: string, photo: Photo, eye: Eye) {
  forget(id);
  photos.set(id, photo);
  closed = false;
  wait();
  stand({ phase: 'photos' });
  set({ ...shots, [id]: { state: 'waiting', stacks: 0, rows: [], at: Date.now() } });
  queue.push({ id, eye });
  void pump();
}
async function pump() {
  if (running) return;
  running = true;
  // the phone's eye looks at one picture at a time
  while (queue.length) {
    const { id, eye } = queue.shift()!;
    const photo = photos.get(id);
    if (!photo || !shots[id] || !round) continue;
    /** a photo taken again while this one was being counted: this one is over */
    const mine = () => photos.get(id) === photo;
    patch(id, { state: 'counting' });
    try {
      const { stacks, draw } = await seeStacks(photo, round.chips, eye);
      if (mine()) {
        patch(id, counted(stacks));
        settle();
      }
      const drawn = await draw(coloursOf(id));
      if (mine()) patch(id, drawn);
    } catch (e) {
      if (mine()) patch(id, { state: 'failed', error: e instanceof ScanError ? e.code : 'eye' });
    }
    settle();
  }
  running = false;
  settle();
}

export function editRow(id: string, i: number, to: { n?: number; color?: ScanColor }) {
  const s = shots[id];
  const row = s?.rows[i];
  if (!row) return;
  patch(id, {
    rows: s.rows.map((r, k) => {
      if (k === i) return { ...r, ...to, n: Math.min(999, Math.max(0, to.n ?? r.n)), edited: true, bySum: false };
      // the other colours of the same stack: they were on the screen, and were left as they are
      return r.stack >= 0 && r.stack === row.stack ? { ...r, edited: true } : r;
    }),
  });
  rethink();
}
/** `stack`: in which one it is; -1 for chips that are not in the picture */
export function addRow(id: string, color: ScanColor, stack = -1) {
  const s = shots[id];
  if (!s) return;
  const row: ShotRow = { color, n: 1, sure: true, phone: null, stack, edited: true };
  const last = s.rows.reduce((at, r, i) => (r.stack === stack ? i : at), -1);
  const rows = s.rows.map((r) => (stack >= 0 && r.stack === stack ? { ...r, edited: true } : r));
  patch(id, { rows: last < 0 ? [...rows, row] : [...rows.slice(0, last + 1), row, ...rows.slice(last + 1)] });
  rethink();
}
/* Somebody is tapping + and −: the sum on the screen follows at once, what that means for
   the other stacks can wait until the finger rests. */
function rethink() {
  clearTimeout(soon);
  soon = setTimeout(settle, 250);
}
export function checkShot(id: string) {
  patch(id, { checked: true });
  settle();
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
  photos.clear();
  clearTimeout(idle);
  clearTimeout(soon);
  closed = false;
  ways = new Map();
  light = [];
  stand({ phase: 'photos', fits: false, suspect: null });
  set({});
}

/** The colour every chip of this player was taken for, stack by stack from the top: for the pictures. */
export const coloursOf = (id: string): string[][] => {
  const hex = new Map(round?.chips.map((c) => [c.color, c.hex]));
  return (shots[id]?.lines ?? []).map((line) => line.map((c) => hex.get(c) ?? SCAN_COLORS[c]));
};
/** The photo itself, as long as it is still here. */
export const photoOf = (id: string): Photo | undefined => photos.get(id);

/* ------------------------------------------------------ how often it is right -- */

/**
 * The only honest answer to "how good is it with OUR chips?" is to keep score.
 *
 * Only counts that were proved go in: the whole table added up to the cent, or somebody
 * opened the photo and confirmed it. A number nobody checked would always look right. The
 * score is more than a statistic: it decides how much the phone is believed the next time
 * (chipOdds, `trustAfter`).
 */
export interface Score {
  by: string;
  /** stacks counted, exactly right, at most one chip off */
  n: number;
  hit: number;
  near: number;
}
const SCORE = 'chipstack.scan.score';
/** Whose record it is: since 28.12.2026 colours are read another way, so that begins a new one. */
const EYE = 'eye2';

function loadScores(): Score[] {
  try {
    const s = JSON.parse(localStorage.getItem(SCORE) ?? '[]') as Score[];
    return Array.isArray(s) ? s.filter((x) => x && typeof x.by === 'string' && x.n > 0) : [];
  } catch {
    return [];
  }
}
export const phoneScore = () => loadScores().find((s) => s.by === EYE);

/** What the phone said about every stack by itself, and what it turned out to be. */
export function compare(id: string, shot: Shot): { phone: Part[] | null; real: Part[] }[] {
  const mine = ways.get(id);
  return (shot.seen ?? []).map((_, i) => {
    const said = [...(mine?.[i]?.list ?? [])].sort((a, b) => b.count * b.colours - a.count * a.colours)[0];
    return { phone: said?.parts ?? null, real: partsOf(shot.rows.filter((r) => r.stack === i)) };
  });
}

export function keepScore(id: string, shot: Shot) {
  const chips = (parts: Part[]) => parts.reduce((n, p) => n + p.n, 0);
  const all = loadScores();
  let s = all.find((x) => x.by === EYE);
  if (!s) all.push(s = { by: EYE, n: 0, hit: 0, near: 0 });
  // what somebody had to say first was not seen by the phone
  const helped = new Set((shot.told ?? []).map((t) => t.stack));
  compare(id, shot).forEach(({ phone, real }, i) => {
    if (!phone) return;
    s.n++;
    if (!helped.has(i) && sameChips(phone, real)) s.hit++;
    if (Math.abs(chips(phone) - chips(real)) <= 1) s.near++;
  });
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
