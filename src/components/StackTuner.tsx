import { useMemo, useState } from 'react';
import { IconEdit, IconReset } from './Icons';
import { useStore } from '../store';
import { handoutAmountOf, handoutLevelOf } from '../lib/startingStack';
import MoneyInput from './MoneyInput';
import BuyInSync from './BuyInSync';
import { useT, useFmt } from '../lib/i18n';

interface Props {
  /** The blind level being played right now, when there is one (the Table tab). */
  levelIdx?: number;
  /** offer to bring seated players onto a changed buy-in (the Table tab; the Plan
   *  tab shows that offer under its own buy-in field instead) */
  syncBuyIn?: boolean;
}

/**
 * THE control that shapes the stack card — how much, and for which blinds.
 *
 * There used to be two chip stacks in the app: the Plan tab's, which answered "what
 * does everyone get for the buy-in", and the Table tab's, which answered "what do I
 * push across for a €45 top-up at level 7". Same question with different inputs, so
 * they are now one card in two places, and this is the piece that says which stack
 * is on screen. Both numbers live in `session` (and therefore in LiveData), so
 * turning the dial on the Plan tab moves the Table tab and the big screen with it.
 *
 * The level stepper never goes below the level being played: chips finer than the
 * table needs are precisely what the whole engine exists to avoid handing out (see
 * `handoutLevelOf`).
 */
const BUY_IN_PRESETS = [5, 10, 20, 50];

export default function StackTuner({ levelIdx, syncBuyIn }: Props) {
  const { state, dispatch } = useStore();
  const t = useT();
  const { money } = useFmt();
  const { session, settings } = state;
  const { buyIn, blindLevels } = session;
  const { currency } = settings;
  const [custom, setCustom] = useState(false);
  /* Before anyone is seated (the Plan tab, or an empty table) the question this row
     answers is "what is the buy-in" — so here it SETS the buy-in. Only once a game
     is running does it become "how much am I handing over" (a €5 top-up), which is
     what it always was and what kept being mistaken for the buy-in: 10 typed into
     'Frei', everybody still on 20. */
  const setsBuyIn = state.ledger.length === 0 || levelIdx === undefined;
  const setBuyIn = (v: number) =>
    dispatch({ type: 'UPDATE_SESSION', patch: { buyIn: Math.max(0, v), handoutAmount: null } });

  const amount = handoutAmountOf(session);
  const level = handoutLevelOf(session, levelIdx);
  /* The lowest level this card may show: the plan's own starting level, or the one
     the clock is on if the game has moved past it. Stepping down to it clears the
     pin rather than saving a number that means the same thing. */
  const floorLevel = handoutLevelOf({ ...session, handoutLevelIdx: null }, levelIdx);
  const maxLevel = Math.max(floorLevel, blindLevels.length - 1);
  const tuned = amount !== buyIn || level !== floorLevel;

  /* The amounts worth one tap: the buy-in itself, the rebuy the Plan tab already
     knows about, and double the buy-in — deduplicated, because a night where the
     rebuy IS twice the buy-in should not get the same button twice. */
  const quick = useMemo(() => {
    if (setsBuyIn) return BUY_IN_PRESETS;
    const out: number[] = [buyIn];
    for (const v of [session.lateRebuyAmount, buyIn * 2]) {
      if (v > 0 && !out.some((x) => Math.abs(x - v) < 0.005)) out.push(v);
    }
    return out;
  }, [buyIn, session.lateRebuyAmount, setsBuyIn]);

  const pickAmount = (v: number) => {
    setCustom(false);
    if (setsBuyIn) return setBuyIn(v);
    dispatch({
      type: 'UPDATE_SESSION',
      patch: { handoutAmount: Math.abs(v - buyIn) < 0.005 ? null : v },
    });
  };

  const pickLevel = (i: number) => {
    const next = Math.min(maxLevel, Math.max(floorLevel, i));
    dispatch({ type: 'UPDATE_SESSION', patch: { handoutLevelIdx: next <= floorLevel ? null : next } });
  };

  const reset = () =>
    dispatch({ type: 'UPDATE_SESSION', patch: { handoutAmount: null, handoutLevelIdx: null } });

  const blind = blindLevels[Math.min(level, blindLevels.length - 1)] ?? null;

  return (
    <div className="stack-tuner">
      {/* What to hand over, and for how much. The buy-in is the left-hand button,
          so the way back to the starting stack is always one tap. */}
      {setsBuyIn && <div className="handout-picks-k">{t('plan.buyIn')}</div>}
      <div className="handout-picks" data-buyin={setsBuyIn || undefined}>
        {quick.map((v, i) => (
          <button
            key={v}
            className={`handout-pick ${!custom && Math.abs((setsBuyIn ? buyIn : amount) - v) < 0.005 ? 'active' : ''}`}
            onClick={() => pickAmount(v)}
          >
            {!setsBuyIn && i === 0 && <small>{t('table.handoutStart')}</small>}
            {money(v, currency)}
          </button>
        ))}
        <button
          className={`handout-pick ${custom || (setsBuyIn && !quick.some((v) => Math.abs(buyIn - v) < 0.005)) ? 'active' : ''}`}
          onClick={() => setCustom((v) => !v)}
          aria-label={t('table.handoutAmount')}
        >
          <IconEdit size={16} /> {t('table.handoutCustom')}
        </button>
      </div>
      {custom && setsBuyIn && (
        <MoneyInput
          className="input handout-amount"
          value={buyIn}
          autoFocus
          ariaLabel={t('plan.buyIn')}
          placeholder={t('newNight.ownAmount')}
          onCommit={setBuyIn}
        />
      )}
      {custom && !setsBuyIn && (
        <>
          <MoneyInput
            className="input handout-amount"
            value={amount}
            ariaLabel={t('table.handoutAmount')}
            onCommit={(v) =>
              dispatch({
                type: 'UPDATE_SESSION',
                patch: { handoutAmount: v > 0 && Math.abs(v - buyIn) >= 0.005 ? v : null },
              })
            }
          />
          {/* "Frei" is the amount to hand over (a €5 top-up), NOT the buy-in — which
              is exactly what was mistaken for it: 10 typed here, everyone still on 20.
              Say so, and offer the one tap that does make it the buy-in. */}
          <div className="faint handout-only-hint">{t('table.handoutOnlyHint')}</div>
          {Math.abs(amount - buyIn) >= 0.005 && amount > 0 && (
            <button
              className="btn btn-ghost btn-block btn-sm mt8"
              onClick={() => {
                setCustom(false);
                dispatch({ type: 'UPDATE_SESSION', patch: { buyIn: amount, handoutAmount: null } });
              }}
            >
              {t('table.handoutAsBuyIn', { amount: money(amount, currency) })}
            </button>
          )}
        </>
      )}
      {(syncBuyIn || setsBuyIn) && <BuyInSync />}

      {/* Which blinds these chips are for. Only shown when there is a ladder to
          walk: with one fixed level the question has no other answer. */}
      {maxLevel > floorLevel && (
        <div className="handout-level-row">
          <span className="handout-level-k">{t('stack.forBlinds')}</span>
          <div className="stepper sm">
            <button onClick={() => pickLevel(level - 1)} disabled={level <= floorLevel} aria-label={t('table.prevLevel')}>
              −
            </button>
            <span className="val">
              {t('stack.levelN', { n: level + 1 })}
              {blind && <small> · {blind.smallBlind}/{blind.bigBlind}</small>}
            </span>
            <button onClick={() => pickLevel(level + 1)} disabled={level >= maxLevel} aria-label={t('table.nextLevelBtn')}>
              +
            </button>
          </div>
        </div>
      )}

      {tuned && (
        <button className="btn btn-ghost btn-block btn-sm mt8" onClick={reset}>
          <IconReset size={16} /> {t('table.handoutBack')}
        </button>
      )}
    </div>
  );
}
