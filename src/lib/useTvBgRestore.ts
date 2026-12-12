import { useEffect } from 'react';
import { useStore } from '../store';
import { photoKey } from './bgPerSkin';

/**
 * The second half of "each TV look keeps its own background" (see `withBgPerSkin`
 * in store.tsx): the restores the reducer cannot do on its own, because they need
 * a lookup — a gallery photo lives in IndexedDB, and a look's default is one of the
 * presets, which stay out of the main bundle. Mounted once at the app root.
 */
export function useTvBgRestore() {
  const { state, dispatch } = useStore();
  const pending = state.settings.tvBgPending;
  useEffect(() => {
    if (!pending) return;
    let cancelled = false;
    void (async () => {
      try {
        if (pending.kind === 'default') {
          const { TV_BACKGROUNDS, DEFAULT_BACKGROUND_OF_SKIN } = await import('./tvBackgrounds');
          const id = DEFAULT_BACKGROUND_OF_SKIN[pending.skin];
          const bg = id ? TV_BACKGROUNDS.find((b) => b.id === id) : undefined;
          if (cancelled) return;
          dispatch({
            type: 'UPDATE_SETTINGS',
            patch: bg
              ? { tvBackground: bg.url, tvBackgroundFocus: { x: 50, y: 50 }, tvBackgroundTone: bg.tone }
              : { tvBackground: null, tvBackgroundFocus: null, tvBackgroundTone: null },
          });
        } else {
          const { listPhotos } = await import('./photoStore');
          const ph = (await listPhotos()).find((p) => photoKey(p.url) === pending.key);
          if (cancelled) return;
          dispatch({
            type: 'UPDATE_SETTINGS',
            // the photo was deleted since: no picture rather than the other look's one
            patch: ph
              ? { tvBackground: ph.url, tvBackgroundFocus: ph.focus, tvBackgroundTone: ph.tone }
              : { tvBackground: null, tvBackgroundFocus: null, tvBackgroundTone: null },
          });
        }
      } catch {
        if (!cancelled) dispatch({ type: 'UPDATE_SETTINGS', patch: { tvBgPending: null } });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [pending, dispatch]);
}
