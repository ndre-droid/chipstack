import { scanChips, type ScanChip } from './chipScan.ts';
import { moneyToUnits } from './distribution.ts';
import { handoutStack, startingStackOf } from './startingStack.ts';
import { hasLeft } from './left.ts';
import type { AppState } from '../types.ts';

/** everybody whose stack can be counted, in seating order */
export const seatedPlayers = ({ ledger }: Pick<AppState, 'ledger'>) => ledger.filter((p) => !hasLeft(p));
/** what has to be on the table, in chip points */
export const onTheTable = ({ ledger, settings }: Pick<AppState, 'ledger' | 'settings'>) =>
  moneyToUnits(ledger.reduce((s, p) => s + (p.buyIn || 0) - (p.cashOut || 0), 0), settings.unitValue);

/** a chip nobody was handed: possible, somebody may have changed small ones into it */
const CHANGED_UP = 0.5;
const UNLIKELY = 0.15;
/** worth more than all the money on the table: only if a buy-in was never entered */
const TOO_MUCH = 0.02;

/**
 * The chips of this set, and how likely each colour is to be on the table tonight.
 *
 * Under a warm lamp a red chip can look brown and a white one yellow, and no camera can
 * help that. But the app has handed the chips out itself: with 50 € in play nobody holds a
 * chip worth 50 €. What was dealt at the start, what a rebuy is paid out in at the blinds
 * played so far, and the next larger chip for changing up: that is what is on the table.
 * It is a leaning, not a rule. A colour that is clearly there is still seen.
 */
export function chipsTonight(
  { denominations, session, settings, ledger }: Pick<AppState, 'denominations' | 'session' | 'settings' | 'ledger'>,
  levelIdx?: number | null,
): ScanChip[] {
  const chips = scanChips(denominations);
  const out = new Set<number>();
  const add = (build: () => { denomsUsed: { value: number }[] }) => {
    try {
      for (const d of build().denomsUsed) out.add(d.value);
    } catch {
      /* an amount that cannot be built adds nothing */
    }
  };
  add(() => startingStackOf(denominations, session, settings.unitValue));
  const amounts = new Set([session.buyIn, session.lateRebuyAmount, ...ledger.map((p) => p.buyIn || 0)].filter((a) => a > 0));
  for (let level = 0; level <= Math.max(0, levelIdx ?? 0); level++) {
    for (const amount of amounts) add(() => handoutStack(denominations, session, settings.unitValue, amount, level));
  }
  if (!out.size) return chips;
  const total = onTheTable({ ledger, settings });
  const largest = Math.max(...out);
  const next = Math.min(...chips.map((c) => c.value).filter((v) => v > largest));
  return chips.map((c) => ({
    ...c,
    odds: total > 0 && c.value > total ? TOO_MUCH : out.has(c.value) ? 1 : c.value === next ? CHANGED_UP : UNLIKELY,
  }));
}
