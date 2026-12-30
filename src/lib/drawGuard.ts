/**
 * A browser that dies while drawing takes the page with it, and a television opens the same
 * page again: without this it would die again, and again, for the rest of the evening.
 *
 * So every first picture is announced before it is drawn and struck off once it stands.
 * Whoever finds two announcements that nobody has struck off was killed by them, and is
 * shown the table the simple way for the night.
 */
const KEY = 'chipstack.drawGuard';
const NIGHT_MS = 12 * 3_600_000;
const DEATHS = 2;

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
const store = (): Store | null => {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
};

const read = (s: Store, now: number): number => {
  try {
    const { n, at } = JSON.parse(s.getItem(KEY) ?? '{}') as { n?: number; at?: number };
    return typeof n === 'number' && typeof at === 'number' && now - at < NIGHT_MS ? n : 0;
  } catch {
    return 0;
  }
};

/** Has drawing killed this browser before? */
export function diedDrawing(s = store(), now = Date.now()): boolean {
  return !!s && read(s, now) >= DEATHS;
}

/** The first picture is about to be drawn. */
export function aboutToDraw(s = store(), now = Date.now()) {
  try {
    s?.setItem(KEY, JSON.stringify({ n: s ? read(s, now) + 1 : 1, at: now }));
  } catch {
    /* no room, no private mode: then there is no guard */
  }
}

/** It stands, or it was put away in good order. */
export function drawnWell(s = store()) {
  try {
    s?.removeItem(KEY);
  } catch {
    /* as above */
  }
}
