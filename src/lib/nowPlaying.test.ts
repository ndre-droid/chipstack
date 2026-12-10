import assert from 'node:assert/strict';
import { toNowPlaying, nowPlayingChanged } from './nowPlayingCore.ts';

const now = 1_000_000;
const a = toNowPlaying({ access: true, playing: true, title: 'Song', artist: 'X', app: 'com.spotify.music', position: 30_000, duration: 200_000 }, now)!;
assert.equal(a.startedAt, now - 30_000);
assert.equal(toNowPlaying({ access: false, title: 'x' }, now), null);
assert.equal(toNowPlaying({ access: true }, now), null);
// three seconds later, same song still running: no push
const b = toNowPlaying({ access: true, playing: true, title: 'Song', artist: 'X', app: 'com.spotify.music', position: 33_000, duration: 200_000 }, now + 3000)!;
assert.equal(nowPlayingChanged(a, b), false);
// a seek, a pause, a new song: push
assert.equal(nowPlayingChanged(a, { ...b, startedAt: b.startedAt! - 20_000 }), true);
assert.equal(nowPlayingChanged(a, { ...b, playing: false }), true);
assert.equal(nowPlayingChanged(a, { ...b, title: 'Other' }), true);
assert.equal(nowPlayingChanged(a, null), true);
assert.equal(nowPlayingChanged(null, null), false);
console.log('nowPlaying: ok');
