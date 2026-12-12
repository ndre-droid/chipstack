import { memo, useEffect, useRef, useState } from 'react';

/**
 * OLED burn-in protection for the big screen. Two parts:
 *
 * 1. `useBurnInShift` — the whole board moves by a few pixels every three minutes,
 *    round a small circle. Nobody notices; the static parts (panel edges, labels,
 *    the ring) no longer sit on exactly the same sub-pixels all night. A static
 *    translate, changed rarely — no animation, no layer.
 *
 * 2. `TvSaver` — when the clock has been paused and nothing has happened for ten
 *    minutes, the board gives way to black (an OLED's pixels are off) with the time
 *    and a small mark that changes place every 20 s. Any key, click or change on the
 *    phone brings the board straight back.
 */
const SHIFT_EVERY_MS = 3 * 60_000;
const SHIFTS: [number, number][] = [[0, 0], [2, 1], [3, -1], [1, -3], [-2, -2], [-3, 1], [-1, 3], [2, 3]];

export function useBurnInShift(enabled: boolean): [number, number] {
  const [i, setI] = useState(0);
  useEffect(() => {
    if (!enabled) {
      setI(0);
      return;
    }
    const id = window.setInterval(() => setI((n) => (n + 1) % SHIFTS.length), SHIFT_EVERY_MS);
    return () => window.clearInterval(id);
  }, [enabled]);
  return SHIFTS[i];
}

const IDLE_MS = 10 * 60_000;
const HOP_MS = 20_000;

const TvSaver = memo(function TvSaver({
  enabled,
  paused,
  activity,
  label,
  hint,
  lang,
}: {
  enabled: boolean;
  /** the clock is not running (or there is none) */
  paused: boolean;
  /** anything that changes when the table does — a new value wakes the screen */
  activity: unknown;
  label: string;
  hint: string;
  lang: string;
}) {
  const last = useRef(Date.now());
  const [on, setOn] = useState(false);
  const wake = () => {
    last.current = Date.now();
    setOn(false);
  };
  // any change at the table, and the clock starting or stopping, count as activity
  useEffect(wake, [activity, paused]);
  useEffect(() => {
    if (!enabled) {
      setOn(false);
      return;
    }
    const tick = () => setOn(paused && Date.now() - last.current > IDLE_MS);
    tick();
    const id = window.setInterval(tick, 15_000);
    const evs = ['keydown', 'pointerdown', 'pointermove', 'wheel', 'touchstart'] as const;
    for (const e of evs) window.addEventListener(e, wake, { passive: true });
    return () => {
      window.clearInterval(id);
      for (const e of evs) window.removeEventListener(e, wake);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, paused]);

  // where the mark sits; hops while faded out, so nothing ever slides
  const [pos, setPos] = useState({ x: 50, y: 50, shown: true });
  useEffect(() => {
    if (!on) return;
    let t2 = 0;
    const id = window.setInterval(() => {
      setPos((p) => ({ ...p, shown: false }));
      t2 = window.setTimeout(() => setPos({ x: 18 + Math.random() * 64, y: 20 + Math.random() * 60, shown: true }), 1300);
    }, HOP_MS);
    return () => {
      window.clearInterval(id);
      window.clearTimeout(t2);
    };
  }, [on]);
  const [, force] = useState(0);
  useEffect(() => {
    if (!on) return;
    const id = window.setInterval(() => force((n) => n + 1), 30_000);
    return () => window.clearInterval(id);
  }, [on]);

  if (!on) return null;
  const time = new Date().toLocaleTimeString(lang === 'en' ? 'en-GB' : 'de-DE', { hour: '2-digit', minute: '2-digit' });
  return (
    <div className="tv-saver" onClick={wake} role="button" aria-label={hint}>
      <div className="tv-saver-mark" style={{ left: `${pos.x}%`, top: `${pos.y}%`, opacity: pos.shown ? 1 : 0 }}>
        <span className="tv-saver-chip" aria-hidden />
        <div className="tv-saver-time">{time}</div>
        <div className="tv-saver-label">{label}</div>
        <div className="tv-saver-hint">{hint}</div>
      </div>
    </div>
  );
});

export default TvSaver;
