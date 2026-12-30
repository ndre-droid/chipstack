import { useStore } from '../store';
import { useT, useFmt } from '../lib/i18n';
import { hasLeft } from '../lib/left';

/**
 * The buy-in was changed after people already sat down. Their rows still carry the
 * old amount (that is what they paid, as far as the app knows), so the pot, the
 * settle-up and the big screen all kept saying €20 while the plan said €10.
 *
 * Rewriting them silently would be wrong mid-game — someone raising the buy-in for
 * latecomers does not mean the early birds paid more — so this asks, once, and only
 * about players still on the old opening buy-in: in play, nothing cashed out, and
 * on the amount most of the table is on. A rebuy shows up as a different amount
 * and is left alone.
 */
export default function BuyInSync() {
  const { state, dispatch } = useStore();
  const t = useT();
  const { money } = useFmt();
  const { buyIn } = state.session;
  const cur = state.settings.currency;
  if (!(buyIn > 0)) return null;
  const inPlay = state.ledger.filter((p) => !hasLeft(p) && (p.buyIn || 0) > 0);
  /* The old opening buy-in is the amount most seats are on. Anyone else at the
     table bought more (a rebuy) or less — their own money, never rewritten here. */
  const tally = new Map<number, number>();
  for (const p of inPlay) {
    const k = Math.round((p.buyIn || 0) * 100);
    tally.set(k, (tally.get(k) ?? 0) + 1);
  }
  let fromC = 0;
  let best = 0;
  for (const [k, n] of tally) if (n > best || (n === best && k < fromC)) { best = n; fromC = k; }
  const from = fromC / 100;
  if (!best || Math.abs(from - buyIn) < 0.005) return null;
  const stale = inPlay.filter((p) => Math.round((p.buyIn || 0) * 100) === fromC);
  return (
    <div className="buyin-sync">
      <span className="buyin-sync-text">
        {t('buyInSync.text', { n: stale.length, from: money(from, cur), to: money(buyIn, cur) })}
      </span>
      <button
        className="btn btn-primary btn-sm"
        onClick={() => dispatch({ type: 'LEDGER_SET_BUYIN', ids: stale.map((p) => p.id), buyIn })}
      >
        {t('buyInSync.apply', { to: money(buyIn, cur) })}
      </button>
    </div>
  );
}
