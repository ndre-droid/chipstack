import { useEffect, useSyncExternalStore } from 'react';
import { sameChips, settleBySum, type Part, type ScanChip, type ScanColor, type ScanStack } from './chipScan.ts';
import { countPhoto, ScanError, type AskFn, type ScanErrorCode, type ScanStep } from './scanRun.ts';

/**
 * The photos of one counting round, and the queue that counts them.
 *
 * It lives outside React on purpose. Taking five photos is a minute's walk round the
 * table; counting them takes a few minutes. If the queue belonged to the sheet, closing
 * the sheet would throw the count away — and a count that keeps somebody looking at a
 * phone instead of their cards is one that does not get done. So the photos are taken,
 * the phone goes back on the table, and the numbers arrive on their own.
 */
export interface ShotRow extends Part {
  /** which stack of the photo it belongs to, from the left; -1 for one added by hand */
  stack: number;
  sure: boolean;
  votes: number[];
  why?: ScanStack['why'];
  /** changed by a person */
  edited?: boolean;
  /** settled by the money on the table, not by looking */
  bySum?: boolean;
}

export interface Shot {
  state: 'waiting' | ScanStep | 'done' | 'failed';
  /** how many stacks are being looked at right now */
  stacks: number;
  rows: ShotRow[];
  /** per stack: what Claude said first — kept to know how often it is right */
  said?: Part[][];
  /** per stack: what the looks that disagreed said */
  other?: Part[][][];
  picture?: string;
  strips?: string[];
  error?: ScanErrorCode;
  /** when the photo was taken */
  at: number;
  /** somebody opened it and said it is right */
  checked?: boolean;
}
export type Shots = Readonly<Record<string, Shot>>;

export interface HowToCount {
  ask: AskFn;
  chips: ScanChip[];
  /** photos counted at the same time */
  parallel: number;
}

const STORE = 'chipstack.scan.round';
/** a round older than this is another night's */
const KEEP_MS = 2 * 3600_000;

let shots: Shots = read();
/** a result arrived from outside and wants to be looked at */
let calling = false;
let calls = 0;
const files = new Map<string, Blob>();
const jobs = new Map<string, AbortController>();
const queue: { id: string; how: HowToCount }[] = [];
let running = 0;
const listeners = new Set<() => void>();

function read(): Shots {
  try {
    const saved = JSON.parse(localStorage.getItem(STORE) ?? 'null') as { at: number; shots: Record<string, Shot> } | null;
    if (saved && Date.now() - saved.at < KEEP_MS && saved.shots && typeof saved.shots === 'object') return saved.shots;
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
    const done = Object.entries(shots).filter(([, s]) => s.state === 'done');
    if (done.length) {
      localStorage.setItem(STORE, JSON.stringify({
        at: Date.now(),
        shots: Object.fromEntries(done.map(([id, s]) => [id, { ...s, picture: undefined, strips: undefined }])),
      }));
    } else localStorage.removeItem(STORE);
  } catch {
    /* full or forbidden: the round simply does not survive a restart */
  }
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

export const isBusy = (s?: Shot) => !!s && s.state !== 'done' && s.state !== 'failed';
/** stacks a person should still look at */
export const openStacks = (s?: Shot) =>
  s?.state === 'done' && !s.checked ? new Set(s.rows.filter((r) => !r.sure && !r.edited).map((r) => r.stack)).size : 0;

function pump() {
  while (queue.length && running < queue[0].how.parallel) {
    const { id, how } = queue.shift()!;
    const file = files.get(id);
    if (!file || !shots[id]) continue;
    const ctl = new AbortController();
    jobs.set(id, ctl);
    running++;
    /** a photo taken again while this one was being counted: this one is over */
    const mine = () => jobs.get(id) === ctl;
    countPhoto(file, how.chips, how.ask, {
      signal: ctl.signal,
      onStep: (state, stacks) => { if (mine()) patch(id, { state, stacks: stacks || shots[id]?.stacks || 0 }); },
    })
      .then((r) => {
        if (!mine()) return;
        files.delete(id);
        patch(id, {
          state: 'done',
          stacks: r.stacks.length,
          rows: r.stacks.flatMap(({ parts, sure, votes, why }, stack) => parts.map((p) => ({ ...p, stack, sure, votes, why }))),
          said: r.stacks.map((s) => s.parts),
          other: r.stacks.map((s) => s.other),
          picture: r.picture,
          strips: r.strips,
        });
      })
      .catch((e: unknown) => {
        if (mine()) patch(id, { state: 'failed', error: e instanceof ScanError ? e.code : 'answer' });
      })
      .finally(() => {
        if (mine()) jobs.delete(id);
        running--;
        pump();
      });
  }
}

/** A photo was taken: put it in the queue, in place of an older one of the same player. */
export function takeShot(id: string, file: Blob, how: HowToCount) {
  jobs.get(id)?.abort();
  jobs.delete(id);
  files.set(id, file);
  const waiting = queue.findIndex((q) => q.id === id);
  if (waiting >= 0) queue.splice(waiting, 1);
  set({ ...shots, [id]: { state: 'waiting', stacks: 0, rows: [], at: Date.now() } });
  queue.push({ id, how });
  pump();
}

/** the same photo once more — for a lost connection, not for a bad picture */
export const canRetry = (id: string) =>
  files.has(id) && shots[id]?.state === 'failed' && !['picture', 'nostack'].includes(shots[id].error ?? '');
export function retryShot(id: string, how: HowToCount) {
  const file = files.get(id);
  if (file) takeShot(id, file, how);
}

export function editRow(id: string, i: number, to: { n?: number; color?: ScanColor }) {
  const s = shots[id];
  if (!s?.rows[i]) return;
  patch(id, {
    rows: s.rows.map((r, k) => (k === i ? { ...r, ...to, n: Math.min(999, Math.max(0, to.n ?? r.n)), edited: true, bySum: false } : r)),
  });
}
export function addRow(id: string, color: ScanColor) {
  const s = shots[id];
  if (s) patch(id, { rows: [...s.rows, { color, n: 1, sure: true, votes: [], stack: -1, edited: true }] });
}
export const checkShot = (id: string) => patch(id, { checked: true });

/**
 * Everybody has been photographed: let the money on the table decide what is still open.
 *
 * If the counts add up as they are, or with exactly one choice among what the looks
 * said, every doubt is gone. Numbers a person has typed are not up for discussion.
 */
export function settleTable(ids: string[], chips: ScanChip[], total: number) {
  const stacks: { id: string; stack: number; rows: ShotRow[]; answers: Part[][] }[] = [];
  for (const id of ids) {
    const s = shots[id];
    if (s?.state !== 'done') return;
    for (const stack of new Set(s.rows.map((r) => r.stack))) {
      const rows = s.rows.filter((r) => r.stack === stack);
      const open = stack >= 0 && rows.every((r) => !r.sure && !r.edited);
      stacks.push({ id, stack, rows, answers: [rows, ...(open ? (s.other?.[stack] ?? []) : [])] });
    }
  }
  const pick = settleBySum(stacks.map((s) => s.answers), chips, total);
  if (!pick) return;
  const next: Record<string, Shot> = { ...shots };
  let changed = false;
  stacks.forEach(({ id, stack, rows, answers }, k) => {
    if (rows.every((r) => r.sure || r.edited)) return;
    changed = true;
    const settled = answers[pick[k]].map((p) => ({ color: p.color, n: p.n, stack, votes: rows[0].votes, sure: true, bySum: true }));
    const at = next[id].rows.findIndex((r) => r.stack === stack);
    const rest = next[id].rows.filter((r) => r.stack !== stack);
    next[id] = { ...next[id], rows: [...rest.slice(0, at), ...settled, ...rest.slice(at)] };
  });
  if (changed) set(next);
}

/** Numbers that were counted somewhere else (the page in Claude) and came back as a link. */
export function receiveShots(back: { id: string; stacks: { color: ScanColor; n: number }[] }[]) {
  clearShots();
  calls++;
  calling = true;
  set(Object.fromEntries(back.map(({ id, stacks }) => [id, {
    state: 'done' as const,
    stacks: stacks.length,
    rows: stacks.map((s, i) => ({ ...s, sure: true, votes: [], stack: i })),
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
    jobs.get(id)?.abort();
    jobs.delete(id);
    files.delete(id);
    delete next[id];
  }
  set(next);
}

export function clearShots() {
  queue.length = 0;
  for (const c of jobs.values()) c.abort();
  jobs.clear();
  files.clear();
  set({});
}

/* ------------------------------------------------------ how often it is right -- */

/**
 * The only honest answer to "how good is it with OUR chips?" is to keep score.
 *
 * Only counts that were proved go in: the whole table added up to the cent, or somebody
 * opened the photo and confirmed it. A number nobody checked would always look right.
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

/** What was said and what it turned out to be, stack by stack. */
export function compare(shot: Shot): { said: Part[]; real: Part[]; votes: number[]; sure: boolean }[] {
  return (shot.said ?? []).map((said, i) => {
    const rows = shot.rows.filter((r) => r.stack === i);
    return { said, real: rows.map((r) => ({ color: r.color, n: r.n })), votes: rows[0]?.votes ?? [], sure: rows.every((r) => r.sure && !r.bySum) };
  });
}

export function keepScore(by: string, shot: Shot) {
  const seen = compare(shot);
  if (!seen.length) return;
  const chips = (parts: Part[]) => parts.reduce((n, p) => n + p.n, 0);
  const all = loadScores();
  const old = all.find((s) => s.by === by) ?? { by, n: 0, hit: 0, near: 0 };
  const now = {
    by,
    n: old.n + seen.length,
    hit: old.hit + seen.filter((s) => sameChips(s.said, s.real)).length,
    near: old.near + seen.filter((s) => Math.abs(chips(s.said) - chips(s.real)) <= 1).length,
  };
  try {
    localStorage.setItem(SCORE, JSON.stringify([...all.filter((s) => s.by !== by), now]));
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
