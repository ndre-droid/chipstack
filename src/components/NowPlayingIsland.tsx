import { memo, useEffect, useState } from 'react';
import type { NowPlaying } from '../types';

/**
 * The music pill at the top right of the big screen, beside the Live pill and
 * dressed like it (panel, hairline, rounded; the TV skin's own colours): a small
 * cover, song · artist, which app, and a hairline of progress. It comes in when a song
 * starts, morphs to the next one, and slips away when the music stops or the phone
 * stops reporting (a song that should have ended a minute ago is not "now playing").
 */
const APPS: [RegExp, string, string][] = [
  [/spotify/i, 'Spotify', '#1ed760'],
  [/soundcloud/i, 'SoundCloud', '#ff5500'],
  [/youtube\.music|apps\.youtube\.music/i, 'YouTube Music', '#ff0033'],
  [/youtube/i, 'YouTube', '#ff0033'],
  [/deezer/i, 'Deezer', '#a238ff'],
  [/tidal/i, 'TIDAL', '#e5e5e5'],
  [/amazon\.mp3|amazonmusic/i, 'Amazon Music', '#25d1da'],
  [/sonos/i, 'Sonos', '#e5e5e5'],
];

function appOf(np: NowPlaying): { name: string; color: string } {
  for (const [re, name, color] of APPS) if (np.app && re.test(np.app)) return { name, color };
  return { name: np.appLabel || '', color: 'var(--acc)' };
}

function NowPlayingIsland({ np }: { np: NowPlaying | null | undefined }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!np?.playing) return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [np?.playing, np?.title]);

  if (!np || !np.playing) return null;
  const elapsed = np.startedAt !== undefined ? now - np.startedAt : undefined;
  // the phone went quiet (screen off, app closed): don't keep a finished song up
  if (np.duration && elapsed !== undefined && elapsed > np.duration + 60_000) return null;
  const pct = np.duration && elapsed !== undefined ? Math.max(0, Math.min(1, elapsed / np.duration)) : null;
  const app = appOf(np);

  return (
    <div
      className="tv-np"
      role="status"
      aria-live="polite"
      style={{ ['--np-app' as string]: app.color }}
    >
      <div className="tv-np-in" key={`${np.title}|${np.artist ?? ''}`}>
        {np.art ? <img className="tv-np-art" src={np.art} alt="" /> : <span className="tv-np-art tv-np-art-none" aria-hidden>♫</span>}
        <span className="tv-np-title">{np.title}</span>
        {np.artist && <span className="tv-np-artist">{np.artist}</span>}
        {app.name && <span className="tv-np-app" title={app.name} aria-label={app.name} />}
        <span className="tv-np-eq" aria-hidden><i /><i /><i /></span>
      </div>
      {pct !== null && (
        <div className="tv-np-bar" aria-hidden>
          <i style={{ width: `${pct * 100}%` }} />
        </div>
      )}
    </div>
  );
}

export default memo(NowPlayingIsland);
