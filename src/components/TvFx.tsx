import { memo, useEffect, useRef, useState } from 'react';

/**
 * The big screen's short, occasional motion: things that happen for a second or two
 * and then are GONE from the DOM, so nothing stays on its own compositor layer all
 * night (the TV draws layers soft — see "crispness" in tv-motion.css).
 *
 *  - a spotlight that wipes across the whole board every few minutes and right
 *    after each level-up
 *  - Sci-Fi only: a scan line that runs down the screen now and then
 *
 * Both sit ABOVE the board (z-index 3) on purpose: an animated layer under the board
 * makes the browser lift the board onto a layer too; one above it does not.
 */

/** true for `on` ms every `every` ms (first beat after `first`) */
export function usePulse(every: number, on: number, first = every, enabled = true): boolean {
  const [active, setActive] = useState(false);
  useEffect(() => {
    if (!enabled) return;
    let off = 0;
    let next = 0;
    const fire = () => {
      setActive(true);
      off = window.setTimeout(() => setActive(false), on);
      next = window.setTimeout(fire, every);
    };
    next = window.setTimeout(fire, first);
    return () => {
      window.clearTimeout(off);
      window.clearTimeout(next);
      setActive(false);
    };
  }, [every, on, first, enabled]);
  return active;
}

const SWEEP_MS = 2600;
const SWEEP_EVERY_MS = 4 * 60_000;

const TvFx = memo(function TvFx({ skin, levelUpSeq, levelUpActive, sweep: sweepOn = true, scifi = true }: { skin: string; levelUpSeq: number; levelUpActive: boolean; sweep?: boolean; scifi?: boolean }) {
  /* the spotlight: on a timer, and once the level-up scene has lifted */
  const [sweep, setSweep] = useState(0);
  const timer = useRef(0);
  useEffect(() => {
    const id = window.setInterval(() => setSweep((n) => n + 1), SWEEP_EVERY_MS);
    const first = window.setTimeout(() => setSweep((n) => n + 1), 20_000);
    return () => {
      window.clearInterval(id);
      window.clearTimeout(first);
    };
  }, []);
  const seenLu = useRef(levelUpSeq);
  useEffect(() => {
    if (levelUpActive || seenLu.current === levelUpSeq) return;
    seenLu.current = levelUpSeq;
    setSweep((n) => n + 1);
  }, [levelUpSeq, levelUpActive]);
  const [showSweep, setShowSweep] = useState(false);
  useEffect(() => {
    if (sweep === 0) return;
    setShowSweep(true);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setShowSweep(false), SWEEP_MS + 100);
  }, [sweep]);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const scan = usePulse(16_000, 2300, 6000, scifi && skin === 'scifi');

  return (
    <>
      {sweepOn && showSweep && <div className="tv-fx-sweep" key={sweep} data-skin={skin} aria-hidden><i /></div>}
      {scan && <div className="tv-fx-scan" aria-hidden />}
    </>
  );
});

export default TvFx;
