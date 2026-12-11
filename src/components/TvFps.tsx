import { useEffect, useState } from 'react';

/**
 * A frame counter for testing the big screen on the real TV: open the TV with
 * `?fps` in the address (or set `localStorage['chipstack.fps'] = '1'`). Shows the
 * frames per second of the last second and the worst of the last ten, which is what
 * a stutter looks like in numbers — and the pixels the browser really draws (an LG
 * TV's browser draws 1920×1080 even on a 4K panel; only video gets the 4K plane).
 */
export const fpsWanted = (() => {
  try {
    return new URLSearchParams(window.location.search).has('fps') || localStorage.getItem('chipstack.fps') === '1';
  } catch {
    return false;
  }
})();

export default function TvFps() {
  const [txt, setTxt] = useState('… fps');
  useEffect(() => {
    let raf = 0;
    let frames = 0;
    let start = performance.now();
    const hist: number[] = [];
    const tick = (now: number) => {
      frames++;
      if (now - start >= 1000) {
        const fps = Math.round((frames * 1000) / (now - start));
        hist.push(fps);
        if (hist.length > 10) hist.shift();
        // what the browser really renders: CSS viewport × device pixel ratio
        const dpr = window.devicePixelRatio || 1;
        const px = `${Math.round(window.innerWidth * dpr)}×${Math.round(window.innerHeight * dpr)}`;
        setTxt(`${fps} fps · min ${Math.min(...hist)} · ${px} px`);
        frames = 0;
        start = now;
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);
  return <div className="tv-fps">{txt}</div>;
}
