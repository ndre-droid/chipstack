import type { LedgerPlayer } from '../types.ts';
import { hasLeft } from './left.ts';

/**
 * A big pot, and only the winner's stack has been counted.
 *
 * Chips do not come out of nowhere: what one stack has gained, another one has lost. So
 * after counting a single player the only thing left to ask is who it came from, and that is
 * one tap instead of a second walk with the camera. The table stays right to the cent, and
 * the big screen shows both of them.
 */
export interface PotMove {
  /** whose stack was counted */
  id: string;
  /** chip points it has more than before (less, if negative) */
  units: number;
  /** when that count began: both belong to the same moment in the story */
  since: number;
}

type Seat = Pick<LedgerPlayer, 'id' | 'chips' | 'out' | 'cashOut'>;

/** Who can it have been? Somebody who is still playing and had that much in front of them. */
export function potPartners<P extends Seat>(ledger: P[], move: PotMove): P[] {
  if (!move.units) return [];
  return ledger.filter((p) => p.id !== move.id && !hasLeft(p) && (p.chips || 0) > 0 && (p.chips || 0) >= move.units);
}

/** what the other one is left with */
export const afterPot = (p: Seat, move: PotMove): number => Math.round(((p.chips || 0) - move.units) * 1000) / 1000;
