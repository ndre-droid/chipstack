/**
 * The television's own screen, as the phone needs to know it to show the SAME
 * picture.
 *
 * The big screen is laid out from three numbers: its CSS viewport (width, height —
 * every `--tv-vmin` and the wide/tall switch come from these) and its display zoom
 * (`Settings.tvScale`, which is per device). The phone's preview used to lay the
 * dashboard out on the PHONE's viewport instead: same component, same data, a
 * different canvas — so the clock, the columns and an arrangement all landed
 * somewhere else than on the wall. The TV now reports these numbers into the
 * session document (`tvScreen`) and the phone renders the big screen on a canvas
 * of exactly that size, scaled down to fit (see TvMode's mirror).
 *
 * Kept outside the store on purpose: it is not a setting, nothing persists it per
 * game, and it must not travel back to the TV inside LiveData.
 */
import { useSyncExternalStore } from 'react';
import type { TvLayout } from '../types';

export interface TvScreen {
  /** CSS px of the TV browser's viewport. */
  w: number;
  h: number;
  /** that screen's own display zoom (Settings.tvScale there) */
  scale: number;
}

/**
 * An arrangement made ON the TV (Magic Remote / controller), reported so the
 * phone's mirror — and the phone's own setup — follow it. `at` is the same
 * newest-wins stamp as `Settings.tvLayoutAt`.
 */
export interface TvArrangement {
  at: number;
  tvLayout: TvLayout | null;
  tvShowStats?: boolean;
  tvStatTiles?: unknown;
  tvShowPlayers?: boolean;
  tvShowLegend?: boolean;
  tvMusicPos?: 'left' | 'center' | 'right';
  tvShowPayouts?: boolean;
  tvShowBustOrder?: boolean;
}

/** What the session document carries under `tvScreen`. */
export interface TvScreenReport extends TvScreen {
  arr?: TvArrangement | null;
}

/** A living-room TV browser (LG webOS included) reports a 1920x1080 CSS viewport. */
export const DEFAULT_TV_SCREEN: TvScreen = { w: 1920, h: 1080, scale: 1 };

const KEY = 'chipstack.tvScreen';

/** Anything that is not a plausible screen falls back to the default, never to 0. */
export function normalizeTvScreen(raw: unknown): TvScreen {
  const r = (raw ?? {}) as Partial<TvScreen>;
  const w = Math.round(Number(r.w));
  const h = Math.round(Number(r.h));
  const scale = Number(r.scale);
  if (!(w >= 320 && w <= 8000 && h >= 240 && h <= 8000)) return { ...DEFAULT_TV_SCREEN };
  return { w, h, scale: scale >= 0.3 && scale <= 4 ? Math.round(scale * 100) / 100 : 1 };
}

export function sameTvScreen(a: TvScreen, b: TvScreen): boolean {
  return a.w === b.w && a.h === b.h && a.scale === b.scale;
}

function load(): TvScreen {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? normalizeTvScreen(JSON.parse(raw)) : { ...DEFAULT_TV_SCREEN };
  } catch {
    return { ...DEFAULT_TV_SCREEN };
  }
}

let current: TvScreen | null = null;
const listeners = new Set<() => void>();

export function getTvScreen(): TvScreen {
  if (!current) current = load();
  return current;
}

/** Remembered across launches: the last TV this phone drove is the best guess for
 *  the next time the preview opens before the TV has said anything. */
export function setTvScreen(next: unknown): void {
  const n = normalizeTvScreen(next);
  if (sameTvScreen(getTvScreen(), n)) return;
  current = n;
  try {
    localStorage.setItem(KEY, JSON.stringify(n));
  } catch {
    /* private mode — the in-memory copy still works for this session */
  }
  listeners.forEach((l) => l());
}

function subscribe(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function useTvScreen(): TvScreen {
  return useSyncExternalStore(subscribe, getTvScreen, getTvScreen);
}

/**
 * How much the TV canvas must shrink to fit a box, and never grow: a phone-sized
 * window is the only place this runs, and blowing a 1080p picture UP would only
 * make the preview lie about how big things are relative to each other — it
 * would not, it scales uniformly — but it would make it blurry. 1 is the cap.
 */
export function fitScale(screen: TvScreen, boxW: number, boxH: number): number {
  if (boxW <= 0 || boxH <= 0) return 1;
  return Math.min(1, boxW / screen.w, boxH / screen.h);
}

/** `tall` below a square, `wide` above it — the switch tv.css used to read off
 *  `@media (max-aspect-ratio: 1/1)`, which on the phone saw the PHONE. */
export function tvShape(screen: Pick<TvScreen, 'w' | 'h'>): 'tall' | 'wide' {
  return screen.w / screen.h > 1 ? 'wide' : 'tall';
}
