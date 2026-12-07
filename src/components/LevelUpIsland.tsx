import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { BlindLevel, Denomination } from '../types';
import { useT } from '../lib/i18n';
import { colorUpEvents } from '../lib/planning';
import { haptic } from '../lib/platform';
import Chip from './Chip';

interface Props {
  levelIdx: number;
  levels: BlindLevel[];
  denominations: Denomination[];
  /** the starting stack's counts, for working out which chips are raced off */
  startCounts: Record<string, number> | null;
  players: number;
  /** cash games have no colour-up */
  colourUp: boolean;
}

const SHOW_MS = 5200;

/**
 * The blinds go up: a pill drops out of the top edge and opens into a card —
 * old blinds struck through, the new ones large, and the chips that leave the
 * table flying off. Closes itself, or on a tap. Modelled on the "island that
 * grows" pattern: one shape morphs instead of a new screen appearing.
 *
 * Only reacts to the level going UP while this screen is mounted; opening the
 * tab mid-level shows nothing.
 */
export default function LevelUpIsland({ levelIdx, levels, denominations, startCounts, players, colourUp }: Props) {
  const t = useT();
  const prev = useRef(levelIdx);
  const [shown, setShown] = useState<{ from: number; to: number } | null>(null);
  const [closing, setClosing] = useState(false);

  useEffect(() => {
    const from = prev.current;
    prev.current = levelIdx;
    if (levelIdx > from && levels[levelIdx]) {
      setClosing(false);
      setShown({ from, to: levelIdx });
      haptic([18, 60, 18]);
    }
  }, [levelIdx, levels]);

  useEffect(() => {
    if (!shown) return;
    const a = window.setTimeout(() => setClosing(true), SHOW_MS);
    return () => window.clearTimeout(a);
  }, [shown]);

  const retired = useMemo(() => {
    if (!shown || !colourUp || !startCounts) return [];
    try {
      const ev = colorUpEvents(startCounts, denominations, levels, 0, Math.max(1, players)).find(
        (e) => e.levelIndex === shown.to,
      );
      return ev?.retirements ?? [];
    } catch {
      return [];
    }
  }, [shown, colourUp, startCounts, denominations, levels, players]);

  if (!shown) return null;
  const oldL = levels[shown.from];
  const newL = levels[shown.to];
  const close = () => setClosing(true);
  const byValue = (v: number) => denominations.find((d) => d.value === v);

  return createPortal(
    <div
      className={`lvl-island ${closing ? 'is-closing' : ''}`}
      role="status"
      aria-live="assertive"
      onClick={close}
      onAnimationEnd={(e) => {
        if (closing && e.animationName === 'island-close') setShown(null);
      }}
    >
      <div className="lvl-island-body">
        <div className="lvl-island-k">{t('levelUp.title', { n: shown.to + 1 })}</div>
        {oldL && (
          <div className="lvl-island-old">
            {oldL.smallBlind} / {oldL.bigBlind}
          </div>
        )}
        <div className="lvl-island-new">
          {newL.smallBlind} / {newL.bigBlind}
        </div>
        {newL.ante ? <div className="lvl-island-ante">{t('common.ante')} {newL.ante}</div> : null}

        {retired.length > 0 && (
          <div className="lvl-island-cu">
            <span className="lvl-island-fly" aria-hidden>
              {retired.slice(0, 3).map((r, i) => {
                const d = byValue(r.fromValue);
                return d ? (
                  <span key={r.fromId} style={{ ['--k' as string]: i }}>
                    <Chip value={d.value} color={d.color} accent={d.accent} size={34} shape={d.shape} />
                  </span>
                ) : null;
              })}
            </span>
            <span>
              🎨 {t('levelUp.colourUp', { from: retired.map((r) => r.fromValue).join(', '), to: retired[0].toValue })}
            </span>
          </div>
        )}
        <div className="lvl-island-hint">{t('levelUp.tap')}</div>
      </div>
    </div>,
    document.body,
  );
}
