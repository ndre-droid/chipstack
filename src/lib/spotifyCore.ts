/** The pure half of lib/spotify (kept apart so it can be unit-tested). */
import type { NowPlaying } from '../types';

export interface SpotifyCurrentlyPlaying {
  is_playing?: boolean;
  progress_ms?: number | null;
  currently_playing_type?: string;
  item?: {
    name?: string;
    duration_ms?: number;
    artists?: { name: string }[];
    album?: { images?: { url: string; width?: number | null }[] };
    // podcasts
    show?: { name?: string; images?: { url: string; width?: number | null }[] };
    images?: { url: string; width?: number | null }[];
  } | null;
}

/** Smallest cover that is still at least 160 px — a bubble does not need 640. */
function pickImage(images: { url: string; width?: number | null }[] | undefined): string | undefined {
  if (!images?.length) return undefined;
  const sized = images.filter((i) => (i.width ?? 0) >= 160).sort((a, b) => (a.width ?? 0) - (b.width ?? 0));
  return (sized[0] ?? images[0]).url;
}

export function spotifyToNowPlaying(j: SpotifyCurrentlyPlaying | null | undefined, now: number): NowPlaying | null {
  const it = j?.item;
  if (!j || !it?.name) return null;
  const artist = it.artists?.length ? it.artists.map((a) => a.name).join(', ') : it.show?.name;
  return {
    title: it.name,
    artist: artist || undefined,
    app: 'spotify',
    art: pickImage(it.album?.images) ?? pickImage(it.images) ?? pickImage(it.show?.images),
    playing: !!j.is_playing,
    duration: it.duration_ms || undefined,
    startedAt: typeof j.progress_ms === 'number' ? now - j.progress_ms : undefined,
  };
}
