import { useEffect, useRef } from 'react';
import { isNative } from './platform';
import type { NowPlaying } from '../types';
import { nowPlayingChanged, toNowPlaying, type Raw } from './nowPlayingCore';

/**
 * The phone side of the TV's music bubble.
 *
 * Android's media sessions (NowPlayingPlugin.java) know what Spotify, SoundCloud,
 * YouTube & co. are playing — on the phone, or with Spotify also on the Xbox or the
 * Sonos the phone is controlling. Every few seconds the phone looks, and only a
 * CHANGE (another song, paused/playing, a seek) is written into the state that is
 * mirrored to the TV: the position travels as `startedAt`, so the TV runs the
 * progress bar on its own and the sync is not hit every three seconds.
 */
type Plugin = {
  access?: () => Promise<{ access: boolean }>;
  openSettings?: () => Promise<void>;
  get?: () => Promise<Raw>;
};

const bridge = (): Plugin | undefined => {
  try {
    if (!isNative()) return undefined;
    return (globalThis as unknown as { Capacitor?: { Plugins?: { NowPlaying?: Plugin } } }).Capacitor?.Plugins?.NowPlaying;
  } catch {
    return undefined;
  }
};

/** Only the Android app can read other apps' players. */
export function nowPlayingAvailable(): boolean {
  return !!bridge()?.get;
}

export async function nowPlayingAccess(): Promise<boolean> {
  try {
    return !!(await bridge()?.access?.())?.access;
  } catch {
    return false;
  }
}

export async function openNowPlayingSettings(): Promise<void> {
  try {
    await bridge()?.openSettings?.();
  } catch {
    /* nothing to open */
  }
}

const POLL_MS = 3000;

export function useNowPlaying(enabled: boolean, current: NowPlaying | null | undefined, set: (np: NowPlaying | null) => void) {
  const last = useRef<NowPlaying | null>(current ?? null);
  last.current = current ?? null;
  useEffect(() => {
    const b = bridge();
    if (!enabled || !b?.get) {
      if (last.current) set(null);
      return;
    }
    let alive = true;
    const tick = async () => {
      try {
        const np = toNowPlaying(await b.get!(), Date.now());
        if (alive && nowPlayingChanged(last.current, np)) set(np);
      } catch {
        /* a failed look is just no news */
      }
    };
    tick();
    const id = window.setInterval(tick, POLL_MS);
    const onVis = () => { if (document.visibilityState === 'visible') tick(); };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      alive = false;
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [enabled, set]);
}
