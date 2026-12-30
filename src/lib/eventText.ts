import type { TimelineEvent } from '../types';

export const EVENT_ICON: Record<TimelineEvent['kind'], string> = {
  join: '🪑',
  buyin: '💶',
  cashout: '🏁',
  bust: '💀',
  count: '🧮',
  pot: '🏆',
  level: '⏱',
};

/** One line of the evening, in words. */
export function eventText(
  e: TimelineEvent,
  t: (key: string, vars?: Record<string, string | number>) => string,
  money: (amount: number, currency: string) => string,
  currency: string,
  unit: number,
): string {
  const name = e.name ?? '';
  switch (e.kind) {
    case 'join':
      return t('timeline.join', { name, amount: money(e.amount ?? 0, currency) });
    case 'buyin':
      return t('timeline.buyin', { name, amount: money(e.amount ?? 0, currency) });
    case 'cashout':
      return t('timeline.cashout', { name, amount: money(e.amount ?? 0, currency) });
    case 'bust':
      return t('timeline.bust', { name });
    case 'pot':
      return t('timeline.pot', { name, from: e.from ?? '', amount: money((e.amount ?? 0) * unit, currency) });
    case 'count':
      return t('timeline.count', { amount: money((e.amount ?? 0) * unit, currency) });
    default:
      return name;
  }
}
