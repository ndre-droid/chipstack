import { useEffect, useRef } from 'react';
import { useStore } from '../store';
import { firebaseConfigured } from './firebaseConfig';
import { HandPost, type TableHand } from './tableHand';

/** Phone: the way to tell the connected wall what the finger is doing. Null inside, and
 *  nothing is loaded or sent, unless this phone runs a session. */
export function useHandPost() {
  const { liveSessionCode: code, liveSessionRole: role } = useStore().state.settings;
  const post = useRef<HandPost | null>(null);
  useEffect(() => {
    if (!firebaseConfigured || role !== 'host' || !code) return;
    const p = new HandPost(async (h) => {
      const { pushHand } = await import('./liveSession');
      await pushHand(code, h);
    });
    post.current = p;
    return () => {
      p.stop();
      post.current = null;
    };
  }, [code, role]);
  return post;
}

/** Wall: the other end of it. `code` null: there is no phone to listen to. */
export function useRemoteHand(code: string | null, onHand: (h: TableHand, old: boolean) => void) {
  const tell = useRef(onHand);
  tell.current = onHand;
  useEffect(() => {
    if (!firebaseConfigured || !code) return;
    let off: (() => void) | null = null;
    let gone = false;
    void import('./liveSession')
      .then(({ subscribeHand }) => {
        if (!gone) off = subscribeHand(code, (h, old) => tell.current(h, old));
      })
      .catch(() => {
        /* without it the wall shows what has happened, and not how */
      });
    return () => {
      gone = true;
      off?.();
    };
  }, [code]);
}
