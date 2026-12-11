import { memo, useEffect, useState, type CSSProperties } from 'react';

/**
 * The slow life under the board: a soft pool of light drifting over the felt and a
 * few motes of gold dust rising through it. Never faster than ten seconds for any
 * move, so nothing here pulls an eye off the clock.
 *
 * The light is drawn SMALL and scaled up: a radial gradient has no edges to go soft,
 * so a quarter-size layer stretched four times looks identical and costs a sixteenth
 * of the memory and fill on a 4K canvas.
 *
 * `lite` (a TV browser, or 4K on few cores) keeps the light, standing still, and no
 * dust: anything moving under the board risks the board being composited soft.
 */
const AMBIENT_SEED = [
  [8, 0.9, 34, 0], [17, 0.6, 46, 9], [26, 1.1, 39, 21], [33, 0.7, 52, 4], [41, 1, 37, 30],
  [49, 0.8, 44, 14], [57, 1.2, 50, 25], [64, 0.7, 41, 6], [72, 0.9, 48, 18], [79, 1.1, 36, 33],
  [86, 0.8, 45, 11], [93, 0.6, 53, 27], [12, 1, 42, 38], [68, 0.9, 47, 40],
] as const;

const TvAmbient = memo(function TvAmbient({ lite, dust = true }: { lite: boolean; dust?: boolean }) {
  // the dust starts after the first paint, so a TV that is still loading fonts and
  // the roster is not also asked to start fourteen animations
  const [live, setLive] = useState(false);
  useEffect(() => {
    const id = window.setTimeout(() => setLive(true), 1500);
    return () => window.clearTimeout(id);
  }, []);
  const motes = AMBIENT_SEED;
  return (
    <div className="tv-ambient" aria-hidden>
      <div className="tv-ambient-light" />
      {dust && live && !lite && (
        <div className="tv-ambient-dust">
          {motes.map(([x, s, dur, delay], i) => (
            <i
              key={i}
              style={{ left: `${x}%`, ['--s' as string]: s, ['--d' as string]: `${dur}s`, ['--w' as string]: `-${delay}s` } as CSSProperties}
            />
          ))}
        </div>
      )}
    </div>
  );
});

export default TvAmbient;
