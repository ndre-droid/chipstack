import { BANK } from './chipFlows';

type T = (key: string, vars?: Record<string, string | number>) => string;

/** What is in the hand and where it is going, in words: the same on the phone and on the wall.
 *  `amount` is ready to print, or null where nobody has said yet how much it is. */
export function carryText(t: T, nameOf: (id: string) => string, { from, over, amount }: { from: string; over: string | null; amount: string | null }): string {
  if (from === BANK) return over ? t('table3d.toPlayer', { amount: amount ?? '', name: nameOf(over) }) : `+${amount ?? ''}`;
  if (over === BANK) return t('table3d.leaves', { name: nameOf(from) });
  return over ? `${nameOf(from)} → ${nameOf(over)}` : nameOf(from);
}
