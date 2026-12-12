import type { Settings, Skin, TvBgMemo } from '../types';

/* ---- one background per TV look ----
   Switching the look (or the phone's look while the TV follows it) swaps the
   background to the one last used with the new look; choosing a background records
   it for the look in use. The very first visit to a look without one picks that
   look's default (resolved in lib/useTvBgRestore, which owns the presets). */
const effSkinOf = (s: Settings): Skin => ((s.tvSkin ?? 'match') === 'match' ? s.skin ?? 'minimal' : (s.tvSkin as Skin));
export const photoKey = (url: string) => `${url.length}:${url.slice(-64)}`;
function bgMemoOf(s: Settings): TvBgMemo {
  const url = s.tvBackground;
  if (!url) return { kind: 'none' };
  if (url.startsWith('data:image/svg')) return { kind: 'svg', url, tone: s.tvBackgroundTone ?? null };
  return { kind: 'photo', key: photoKey(url) };
}
export function withBgPerSkin(prev: Settings, next: Settings, patch: Partial<Settings>): Settings {
  const before = effSkinOf(prev);
  const after = effSkinOf(next);
  if ('tvBackground' in patch) {
    // a background chosen: it belongs to the look in use
    return { ...next, tvBgBySkin: { ...next.tvBgBySkin, [after]: bgMemoOf(next) }, tvBgPending: null };
  }
  if (before === after) return next;
  // the look changed: keep what the old one had, bring back what the new one had
  const memo = { ...next.tvBgBySkin, [before]: bgMemoOf(prev) };
  const want = memo[after];
  const out: Settings = { ...next, tvBgBySkin: memo, tvBgPending: null };
  if (!want) {
    out.tvBgPending = { kind: 'default', skin: after };
  } else if (want.kind === 'none') {
    Object.assign(out, { tvBackground: null, tvBackgroundFocus: null, tvBackgroundTone: null });
  } else if (want.kind === 'svg') {
    Object.assign(out, { tvBackground: want.url, tvBackgroundFocus: { x: 50, y: 50 }, tvBackgroundTone: want.tone });
  } else {
    out.tvBgPending = { kind: 'photo', key: want.key };
  }
  return out;
}

