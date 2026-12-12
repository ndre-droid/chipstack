import { memo } from 'react';
import { usePulse } from './TvFx';

/**
 * The break, inside the ring: a small deck beside the cup that gets shuffled now and
 * then — split in two, riffled back together, squared up, and the top card turned to
 * show a suit before it goes back. Runs for under three seconds every eight, so it
 * is a moment, not a loop (tv-motion.css, "break scene").
 */
const SUITS = ['♠', '♥', '♦', '♣'];

const TvShuffle = memo(function TvShuffle() {
  const run = usePulse(8000, 2800, 1200);
  // a different suit each round, without state: the pulse count is the clock
  const suit = SUITS[Math.floor(Date.now() / 8000) % 4];
  return (
    <div className="tv-shuffle" data-run={run ? '' : undefined}>
      {[0, 1, 2, 3, 4, 5].map((k) => (
        <i key={k} style={{ ['--k' as string]: k }} data-half={k % 2 ? 'r' : 'l'} />
      ))}
      <b data-red={suit === '♥' || suit === '♦' ? '' : undefined}>
        <span>{suit}</span>
      </b>
    </div>
  );
});

export default TvShuffle;
