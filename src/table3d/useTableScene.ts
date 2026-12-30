import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { aboutToDraw, diedDrawing, drawnWell } from '../lib/drawGuard';
import { LOOKS, type LookId } from './looks';
import type { SceneOptions, TableScene } from './scene';

/**
 * A window with the 3D table in it: how big it is, and the picture once it is there.
 *
 * three.js is fetched on first use, so there is always a moment without it (`ready`), and
 * there are devices without the means to draw it at all: `onFail` is told once, whether it
 * would not load, would not start, gave up half way or has brought the browser down before,
 * and the caller shows something else.
 */
export function useTableScene(lookId: LookId, options: Omit<SceneOptions, 'onError'>, onFail: () => void) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const scene = useRef<TableScene | null>(null);
  const [size, setSize] = useState({ w: 0, h: 0, k: 1 });
  const [ready, setReady] = useState(false);
  const failed = useRef(onFail);
  failed.current = onFail;
  const opts = useRef(options);
  opts.current = options;

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    // a tab that is not on top has no size: the table stays as it was
    const read = () => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      if (w < 40 || h < 40) return;
      // the big screen is laid out small and zoomed up: `k` is what is really lit
      const k = Math.round((el.getBoundingClientRect().width / w) * 20) / 20 || 1;
      setSize((s) => (s.w === w && s.h === h && s.k === k ? s : { w, h, k }));
    };
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    let alive = true;
    let made: TableScene | null = null;
    const el = canvas.current;
    if (!el) return;
    setReady(false);
    const give = () => {
      if (alive) failed.current();
    };
    const lost = (e: Event) => {
      e.preventDefault();
      give();
    };
    el.addEventListener('webglcontextlost', lost);
    // see lib/drawGuard: leaving in good order is not dying
    let proof: number | null = null;
    const well = () => {
      if (proof) window.clearTimeout(proof);
      drawnWell();
    };
    const stands = () => {
      if (!proof) proof = window.setTimeout(drawnWell, 3000);
    };
    window.addEventListener('pagehide', well);
    (async () => {
      if (diedDrawing()) throw new Error('drawing has killed this browser before');
      const [{ TableScene: Scene }] = await Promise.all([
        import('./scene'),
        // the numbers on the cloth are drawn once: with the right font or not at all
        document.fonts?.load(LOOKS[lookId].font.replace('{s}', '40')).catch(() => []),
      ]);
      if (!alive) return;
      aboutToDraw();
      made = await Scene.open(el, LOOKS[lookId], { tokens: opts.current.tokens, onLand: () => opts.current.onLand?.(), onRest: () => { stands(); opts.current.onRest?.(); }, onError: give });
      if (!alive) {
        made.dispose();
        return;
      }
      scene.current = made;
      if (import.meta.env.DEV) (globalThis as unknown as { __table?: TableScene }).__table = made;
      setReady(true);
    })().catch(give);
    return () => {
      alive = false;
      well();
      window.removeEventListener('pagehide', well);
      el.removeEventListener('webglcontextlost', lost);
      scene.current = null;
      made?.dispose();
    };
  }, [lookId]);

  return { box, canvas, scene, size, ready };
}
