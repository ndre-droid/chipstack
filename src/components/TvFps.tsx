import { useEffect, useState } from 'react';

/**
 * A frame counter for testing the big screen on the real TV: open the TV with
 * `?fps` in the address (or set `localStorage['chipstack.fps'] = '1'`). Shows the
 * frames per second of the last second and the worst of the last ten, which is what
 * a stutter looks like in numbers.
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
        setTxt(`${fps} fps · min ${Math.min(...hist)}`);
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
