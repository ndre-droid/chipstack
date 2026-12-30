import type { LedgerPlayer } from '../types';

/**
 * Has this player left the table? `out` says so, in both directions.
 *
 * Money taken off the table only counts as leaving where nobody ever said anything (a
 * ledger from before the flag). It used to count always, so whoever cashed out and bought
 * back in stayed gone for the rest of the night: the list had them playing, but a stack
 * typed for them was dropped, every count skipped them and the television wrote "left"
 * under their name.
 */
export const hasLeft = (p: Pick<LedgerPlayer, 'out' | 'cashOut'>): boolean => p.out ?? (p.cashOut || 0) > 0;
