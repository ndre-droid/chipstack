import assert from 'node:assert/strict';
import { spotifyToNowPlaying } from './spotifyCore.ts';

const now = 5_000_000;
const track = spotifyToNowPlaying(
  {
    is_playing: true,
    progress_ms: 42_000,
    item: {
      name: 'Hey Jude',
      duration_ms: 431_000,
      artists: [{ name: 'The Beatles' }, { name: 'Guest' }],
      album: { images: [{ url: 'big', width: 640 }, { url: 'mid', width: 300 }, { url: 'small', width: 64 }] },
    },
  },
  now,
)!;
assert.equal(track.title, 'Hey Jude');
assert.equal(track.artist, 'The Beatles, Guest');
assert.equal(track.art, 'mid'); // smallest that is still ≥ 160 px
assert.equal(track.startedAt, now - 42_000);
assert.equal(track.app, 'spotify');
assert.equal(track.playing, true);

// podcast episode: the show stands in for the artist
const ep = spotifyToNowPlaying({ is_playing: false, progress_ms: 0, item: { name: 'Folge 12', show: { name: 'Mein Podcast' }, images: [{ url: 'ep', width: 300 }] } }, now)!;
assert.equal(ep.artist, 'Mein Podcast');
assert.equal(ep.art, 'ep');
assert.equal(ep.playing, false);

// nothing / an ad (item null)
assert.equal(spotifyToNowPlaying({ is_playing: true, item: null }, now), null);
assert.equal(spotifyToNowPlaying(null, now), null);
console.log('spotifyCore: ok');
