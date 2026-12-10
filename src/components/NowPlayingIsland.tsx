import { memo, useEffect, useState } from 'react';
import type React from 'react';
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

/** While the screen is being arranged: ‹ › on the pill move it between the corners. */
export interface MusicArrange {
  label: string;
  pos: 'left' | 'center' | 'right';
  onMove: (step: -1 | 1) => void;
  left: string;
  right: string;
}

function ArrowsAround({ a, children }: { a: MusicArrange; children: React.ReactNode }) {
  return (
    <>
      <button className="tv-np-move" onClick={() => a.onMove(-1)} disabled={a.pos === 'left'} aria-label={a.left} title={a.left}>‹</button>
      {children}
      <button className="tv-np-move" onClick={() => a.onMove(1)} disabled={a.pos === 'right'} aria-label={a.right} title={a.right}>›</button>
    </>
  );
}

function NowPlayingIsland({ np, arrange }: { np: NowPlaying | null | undefined; arrange?: MusicArrange }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!np?.playing) return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [np?.playing, np?.title]);

  const elapsed = np?.startedAt !== undefined ? now - np.startedAt : undefined;
  // the phone went quiet (screen off, app closed): don't keep a finished song up
  const stale = !!np?.duration && elapsed !== undefined && elapsed > np.duration + 60_000;
  if (!np || !np.playing || stale) {
    // nothing playing: only while arranging, a stand-in so there is something to move
    if (!arrange) return null;
    return (
      <div className="tv-np" data-arranging="" data-empty="">
        <div className="tv-np-in">
          <ArrowsAround a={arrange}>
            <span className="tv-np-art tv-np-art-none" aria-hidden>♫</span>
            <span className="tv-np-title">{arrange.label}</span>
          </ArrowsAround>
        </div>
      </div>
    );
  }
  const pct = np.duration && elapsed !== undefined ? Math.max(0, Math.min(1, elapsed / np.duration)) : null;
  const app = appOf(np);

  return (
    <div
      className="tv-np"
      data-arranging={arrange ? '' : undefined}
      role="status"
      aria-live="polite"
      style={{ ['--np-app' as string]: app.color }}
    >
      <div className="tv-np-in" key={`${np.title}|${np.artist ?? ''}`}>
        {(() => {
          const body = (
            <>
              {np.art ? <img className="tv-np-art" src={np.art} alt="" /> : <span className="tv-np-art tv-np-art-none" aria-hidden>♫</span>}
              <span className="tv-np-title">{np.title}</span>
              {np.artist && <span className="tv-np-artist">{np.artist}</span>}
              {app.name && <span className="tv-np-app" title={app.name} aria-label={app.name} />}
              <span className="tv-np-eq" aria-hidden><i /><i /><i /></span>
            </>
          );
          return arrange ? <ArrowsAround a={arrange}>{body}</ArrowsAround> : body;
        })()}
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
