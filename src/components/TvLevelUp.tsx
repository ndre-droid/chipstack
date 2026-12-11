import { useEffect, useRef, useState } from 'react';
import Chip from './Chip';

/** How long the whole level-up moment owns the screen, in ms (see --tv-t-scene). */
export const LEVEL_UP_MS = 2600;

/**
 * The level-up as a short sequence instead of a flash: a band of light crosses the
 * felt, a chip spins over the screen, "Blinds up" and the new blinds come in one
 * after the other, and the panels give a small nod in turn (`data-lu` on `.tv`).
 *
 * Over the board, never instead of it — it lets the clock show through, and it takes
 * no input, so a remote press during it still reaches the controls.
 *
 * Every moving part is a transform or an opacity, the only two things a TV browser
 * can animate without repainting the screen each frame.
 */
export default function TvLevelUp({
  seq,
  title,
  blinds,
  skin,
  chip,
  onActive,
}: {
  /** bumps by one for every level-up; 0 = none yet */
  seq: number;
  title: string;
  blinds: string;
  skin: string;
  chip: { value: number; color: string; accent: string } | null;
  onActive?: (on: boolean) => void;
}) {
  const [shown, setShown] = useState(0);
  const first = useRef(seq);
  useEffect(() => {
    if (seq === first.current) return; // what was already up when the screen opened
    setShown(seq);
    onActive?.(true);
    const id = window.setTimeout(() => {
      setShown(0);
      onActive?.(false);
    }, LEVEL_UP_MS);
    return () => window.clearTimeout(id);
    // onActive is a setter from the parent; the effect is about seq only
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seq]);

  if (!shown) return null;
  return (
    <div className="tv-lu" key={shown} data-skin={skin} aria-live="polite">
      <div className="tv-lu-scrim" />
      <div className="tv-lu-sweep" />
      {skin === 'pokernacht' ? (
        <div className="tv-lu-suits" aria-hidden>
          {['♠', '♥', '♦', '♣'].map((s, i) => <i key={s} style={{ ['--i' as string]: i } as React.CSSProperties}>{s}</i>)}
        </div>
      ) : (
        chip && (
          <div className="tv-lu-chip" aria-hidden>
            <Chip value={chip.value} color={chip.color} accent={chip.accent} size={220} />
          </div>
        )
      )}
      <div className="tv-lu-text">
        <div className="tv-lu-title">{title}</div>
        <div className="tv-lu-blinds">{blinds}</div>
      </div>
    </div>
  );
}
