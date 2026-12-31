import type { BlindLevel } from '../types';

/** The blinds as they are printed on the cloth: the same words on the phone (LiveTable) and on
 *  the wall (TvTableLive). `timed`: a clock raises them. */
export function tablePrint(t: (key: string, vars?: Record<string, string | number>) => string, levels: BlindLevel[], levelIdx: number, timed: boolean) {
  const level = levels[Math.min(levelIdx, levels.length - 1)];
  const next = levels[levelIdx + 1];
  return {
    top: `${t('tv.level', { n: levelIdx + 1 })}${level?.ante ? ` · ${t('common.ante')} ${level.ante}` : ''}`,
    blinds: level ? `${level.smallBlind} / ${level.bigBlind}` : '—',
    next: next ? t('tv.next', { blinds: `${next.smallBlind} / ${next.bigBlind}` }) : t(timed ? 'tv.finalLevel' : levels.length > 1 ? 'tv.topLevel' : 'tv.blindsFixed'),
  };
}
