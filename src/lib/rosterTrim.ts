import type { LedgerPlayer } from '../types.ts';

/**
 * The "−" next to the player count on the Chips tab.
 *
 * Seating four people with one tap and then wanting three is common; walking to the
 * Table tab to delete one by hand is not. But the roster holds money, so "−" may only
 * take away somebody nothing has happened to yet: still on the buy-in they sat down
 * with, no rebuy, no cash-out, not busted, no knockouts, never counted. The newest
 * such seat goes first. If everybody has already played, there is nothing safe to
 * remove here — that is a decision for the Table tab, with its undo.
 */
export function isUntouched(p: LedgerPlayer, buyIn: number): boolean {
  return (
    !p.out &&
    p.cashOut === 0 &&
    p.buyIn === buyIn &&
    !p.knockouts &&
    (p.chipHistory?.length ?? 0) === 0 &&
    (p.chips ?? null) === (p.stakeChips ?? null)
  );
}

export function removablePlayerId(ledger: LedgerPlayer[], buyIn: number): string | null {
  for (let i = ledger.length - 1; i >= 0; i--) if (isUntouched(ledger[i], buyIn)) return ledger[i].id;
  return null;
}
