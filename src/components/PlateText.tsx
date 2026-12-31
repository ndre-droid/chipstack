import { useFmt, useT } from '../lib/i18n';
import { hasLeft } from '../lib/left';
import { netOf } from '../lib/settle';
import type { Pop } from '../lib/usePops';
import type { LedgerPlayer } from '../types';

/** What is written beside a player's token: who, how much, and how it is going. The same words
 *  on the phone's table (`lt`) and on the wall's (`tvl`): only the letters differ. */
export default function PlateText({ p, unit, currency, pops, k }: { p: LedgerPlayer; unit: number; currency: string; pops: Pop[]; k: 'lt' | 'tvl' }) {
  const t = useT();
  const { money } = useFmt();
  const net = netOf(p, unit);
  const holds = money((p.chips || 0) * unit, currency);
  return (
    <>
      <span className={`${k}-name`}>{p.name || t('roster.name')}</span>
      {hasLeft(p) ? (
        <span className={`${k}-amt is-gone`}>{(p.cashOut || 0) > 0 ? t('roster.out') : t('roster.busted')}</span>
      ) : (
        <span className={`${k}-amt`} style={holds.length > 8 ? { fontSize: `${8 / holds.length}em` } : undefined}><b>{(p.chips || 0) > 0 || p.chips === 0 ? holds : '—'}</b></span>
      )}
      {pops.filter((x) => x.id === p.id).map((x) => (
        <span key={x.key} className={`${k}-pop ${x.units > 0 ? 'pos' : 'neg'}`} aria-hidden>{x.units > 0 ? '+' : '−'}{money(Math.round(Math.abs(x.units) * unit * 100) / 100, currency)}</span>
      ))}
      <span className={`${k}-net ${net > 0.004 ? 'pos' : net < -0.004 ? 'neg' : ''}`}>
        {net > 0.004 ? '+' : net < -0.004 ? '−' : '±'}{money(Math.abs(net), currency)}
      </span>
    </>
  );
}
