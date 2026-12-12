import { memo, useRef } from 'react';
import { useT } from '../lib/i18n';
import { useFitRows } from '../lib/useFitRows';

/**
 * Poker hand ranking for the big screen — the cheat sheet newcomers keep looking
 * at. Ten rows, strongest first: rank, five cards, name, and (when the panel is
 * tall enough) a one-line rule. Cards that do not count towards the hand are
 * dimmed, so the eye goes to what makes it.
 *
 * Suits are drawn as SVG, not as ♠♥♦♣ characters: Android TV browsers render the
 * heart and diamond as colour emoji, which would break the card faces.
 */

type Suit = 's' | 'h' | 'd' | 'c';
/** rank + suit, and whether the card counts towards the hand */
type Card = [string, Suit, boolean?];

export const HANDS: { id: string; cards: Card[] }[] = [
  { id: 'royal', cards: [['A', 's'], ['K', 's'], ['Q', 's'], ['J', 's'], ['10', 's']] },
  { id: 'straightFlush', cards: [['9', 'h'], ['8', 'h'], ['7', 'h'], ['6', 'h'], ['5', 'h']] },
  { id: 'quads', cards: [['A', 'c'], ['A', 'd'], ['A', 'h'], ['A', 's'], ['K', 'd', false]] },
  { id: 'fullHouse', cards: [['K', 's'], ['K', 'h'], ['K', 'd'], ['10', 'c'], ['10', 'h']] },
  { id: 'flush', cards: [['A', 'd'], ['J', 'd'], ['8', 'd'], ['5', 'd'], ['3', 'd']] },
  { id: 'straight', cards: [['9', 'c'], ['8', 'd'], ['7', 's'], ['6', 'h'], ['5', 'c']] },
  { id: 'trips', cards: [['Q', 'h'], ['Q', 'c'], ['Q', 's'], ['7', 'd', false], ['2', 'c', false]] },
  { id: 'twoPair', cards: [['J', 's'], ['J', 'h'], ['4', 'c'], ['4', 'd'], ['A', 's', false]] },
  { id: 'pair', cards: [['10', 'h'], ['10', 'c'], ['K', 's', false], ['8', 'd', false], ['3', 'c', false]] },
  { id: 'highCard', cards: [['A', 's'], ['Q', 'd', false], ['9', 'c', false], ['6', 'h', false], ['2', 's', false]] },
];

const SUIT_PATH: Record<Suit, string> = {
  s: 'M12 2C9 6 4 9 4 13.2 4 16 6.1 18 8.6 18c1.4 0 2.5-.6 3-1.4-.2 2.1-1 3.6-2.4 4.4h5.6c-1.4-.8-2.2-2.3-2.4-4.4.5.8 1.6 1.4 3 1.4 2.5 0 4.6-2 4.6-4.8C20 9 15 6 12 2z',
  h: 'M12 21s-8.5-5.4-8.5-11.4C3.5 6.5 5.7 4.5 8.2 4.5c1.7 0 3 .9 3.8 2.3.8-1.4 2.1-2.3 3.8-2.3 2.5 0 4.7 2 4.7 5.1C20.5 15.6 12 21 12 21z',
  d: 'M12 2.5 19.5 12 12 21.5 4.5 12z',
  c: 'M12 3a4 4 0 0 0-3.7 5.6A4 4 0 1 0 10.8 15c-.2 2.3-1 3.9-2.5 5h7.4c-1.5-1.1-2.3-2.7-2.5-5a4 4 0 1 0 2.5-6.4A4 4 0 0 0 12 3z',
};

function SuitIcon({ suit }: { suit: Suit }) {
  return (
    <svg className="tvh-suit" viewBox="0 0 24 24" aria-hidden>
      <path d={SUIT_PATH[suit]} />
    </svg>
  );
}

/** `cols`: 2 lays the ten hands out as two columns of five (wide panels). */
function TvHands({ cols = 1, swap = null }: { cols?: 1 | 2; swap?: 'out' | 'in' | null }) {
  const t = useT();
  const ref = useRef<HTMLDivElement>(null);
  useFitRows(ref, Math.ceil(HANDS.length / cols), '.tvh-head');
  return (
    <div className="tv-hands" data-cols={cols} data-swap={swap ?? undefined} ref={ref} role="list" aria-label={t('hands.title')}>
      <div className="tv-legend-h tvh-head">
        <span>{t('hands.title')}</span>
        <span className="tvh-order">▲ {t('hands.strongest')}</span>
      </div>
      {HANDS.map((h, i) => (
        <div className="tvh-row" role="listitem" key={h.id}>
          <span className="tvh-rank">{i + 1}</span>
          <span className="tvh-cards" aria-hidden>
            {h.cards.map(([r, s, counts], k) => (
              <span
                key={k}
                className={`tvh-card ${s === 'h' || s === 'd' ? 'is-red' : 'is-black'} ${counts === false ? 'is-kicker' : ''}`}
              >
                <span className="tvh-r">{r}</span>
                <SuitIcon suit={s} />
              </span>
            ))}
          </span>
          <span className="tvh-text">
            <span className="tvh-name">{t(`hands.${h.id}`)}</span>
            <span className="tvh-rule">{t(`hands.${h.id}Rule`)}</span>
          </span>
        </div>
      ))}
    </div>
  );
}

export default memo(TvHands);
