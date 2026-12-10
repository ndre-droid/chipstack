/** The pure half of lib/nowPlaying (kept apart so it can be unit-tested). */
import type { NowPlaying } from '../types';

export type Raw = {
  access?: boolean;
  playing?: boolean;
  title?: string;
  artist?: string;
  app?: string;
  appLabel?: string;
  art?: string;
  duration?: number;
  position?: number;
};

/** Turn the plugin's answer into what the TV gets; null = nothing to show. */
export function toNowPlaying(r: Raw | undefined, now: number): NowPlaying | null {
  if (!r || !r.access || !r.title) return null;
  return {
    title: r.title,
    artist: r.artist || undefined,
    app: r.app || undefined,
    appLabel: r.appLabel || undefined,
    art: r.art || undefined,
    playing: !!r.playing,
    duration: r.duration && r.duration > 0 ? r.duration : undefined,
    startedAt: typeof r.position === 'number' ? now - r.position : undefined,
  };
}

/** Worth a push? Same song, same state and the clock within 3 s = no. */
export function nowPlayingChanged(a: NowPlaying | null, b: NowPlaying | null): boolean {
  if (!a || !b) return a !== b;
  if (a.title !== b.title || a.artist !== b.artist || a.app !== b.app || a.playing !== b.playing) return true;
  if (a.art !== b.art) return true;
  if (a.playing && a.startedAt !== undefined && b.startedAt !== undefined) return Math.abs(a.startedAt - b.startedAt) > 3000;
  return false;
}

