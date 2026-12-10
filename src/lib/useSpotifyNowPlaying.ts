import { useEffect, useState } from 'react';
import { pollSpotify, spotifyConnected } from './spotify';
import type { NowPlaying } from '../types';

/**
 * The TV's own Spotify look-out: every few seconds while music plays, less often
 * while nothing does, not at all while the page is hidden. Spotify's 429 is
 * honoured (Retry-After) — development-mode apps have a small shared quota.
 */
const PLAYING_MS = 5000;
const IDLE_MS = 15000;

export function useSpotifyConnected(): boolean {
  const [on, setOn] = useState(spotifyConnected);
  useEffect(() => {
    const update = () => setOn(spotifyConnected());
    window.addEventListener('chipstack-spotify', update);
    window.addEventListener('storage', update);
    return () => {
      window.removeEventListener('chipstack-spotify', update);
      window.removeEventListener('storage', update);
    };
  }, []);
  return on;
}

export function useSpotifyNowPlaying(enabled: boolean): NowPlaying | null {
  const [np, setNp] = useState<NowPlaying | null>(null);
  useEffect(() => {
    if (!enabled) { setNp(null); return; }
    let alive = true;
    let timer = 0;
    const loop = async () => {
      if (!alive) return;
      let next = IDLE_MS;
      if (document.visibilityState === 'visible') {
        try {
          const r = await pollSpotify();
          if (!alive) return;
          if (r.kind === 'ok') {
            setNp(r.np);
            next = r.np?.playing ? PLAYING_MS : IDLE_MS;
          } else if (r.kind === 'wait') {
            next = r.ms;
          } else {
            setNp(null);
            return; // logged out: the connect button takes over
          }
        } catch {
          /* offline for a moment: try again later */
        }
      }
      timer = window.setTimeout(loop, next);
    };
    loop();
    const onVis = () => { if (document.visibilityState === 'visible') { window.clearTimeout(timer); loop(); } };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      alive = false;
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [enabled]);
  return np;
}
