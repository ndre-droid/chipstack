import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { morph, morphBack } from '../lib/morph';
import { hasLeft } from '../lib/left';
import { useStore } from '../store';
import { useT, useFmt } from '../lib/i18n';
import { IconCamera, IconCheck, IconClose, IconMore, IconPlus, IconReset, IconSort, IconTrash } from './Icons';
import { EmojiPicker } from './EmojiPicker';
import CountStack from './CountStack';
import CountRound from './CountRound';
import PlayerSheet from './PlayerSheet';
import Sparkline from './Sparkline';
import { handoutStack } from '../lib/startingStack';
import { breakEven, netTrail } from '../lib/chipTrail';
import { moneyToUnits } from '../lib/distribution';
import { parseMoney } from '../lib/money';
import { afterPot, potPartners, type PotMove } from '../lib/potMove';
import { useConfirm } from './Confirm';
import { netOf } from '../lib/settle';
import { useBackHandler } from '../lib/backHandler';
import { resetLocalClock } from '../lib/localClock';
import { haptic } from '../lib/platform';
import PeoplePicker from './PeoplePicker';
import { dropOldShots, dropShots, isBusy, useShots } from '../lib/scanSession';
import { canLook } from '../lib/eye';
import { ageLabel, oldestCountedAt, rowAgeOf, STALE_MS } from '../lib/countAge';
import type { LedgerSnapshot } from '../types';
import LiveTable from './LiveTable';
import { TABLE_MAX } from '../lib/tableFit';
import { chip3dSupported } from '../lib/chip3d';

/** how old the newest count may get before the roster nudges you to count again */
/** how long the undo offer stays up after a counting round */
const UNDO_MS = 8000;
/** ...and this long if there is something to answer */
const ASK_MS = 25_000;

type Prompt = { id: string; kind: 'cashout' | 'rebuy' };
/** the chips to physically hand over after a buy-in, shown until dismissed */
type Handout = { id: string; amount: number; denoms: { value: number; color: string; accent: string; n: number }[] };

/**
 * THE player list for the night — the ONLY one. Everything that happens to a player
 * mid-game lives here: joining, rebuying (fixed or any amount), having their stack
 * counted, cashing out, busting, coming back for another buy-in, and correcting any
 * of it after the fact via the per-player sheet.
 *
 * Money is cumulative: `buyIn` is every euro that went on the table for that player
 * and `cashOut` every euro that came off, so cashing out ADDS to `cashOut` and a
 * later re-entry ADDS to `buyIn` — the earlier cash-out stays on the record and the
 * net stays right. Stacks (`chips`) are an overview figure and never feed settlement.
 */
/**
 * `countRequest` opens the counting round from outside the card — the big screen asks
 * for it by bumping the number — and `onCountClosed` fires when THAT round is done,
 * so whoever asked can put its own screen back. Opening it from the roster's own
 * button is unchanged and reports nothing: the caller only hears about the rounds it
 * started itself.
 */
function PlayerRoster({
  levelIdx,
  countRequest = 0,
  onCountClosed,
  onLevel,
  noTable = false,
  onNoTable,
}: {
  levelIdx?: number;
  countRequest?: number;
  onCountClosed?: () => void;
  /** raise or lower the blinds from the table view; absent when a clock does it */
  onLevel?: (delta: number) => void;
  /** this device has tried to draw the table and could not: the list it is */
  noTable?: boolean;
  onNoTable?: () => void;
}) {
  const { state, dispatch } = useStore();
  const t = useT();
  const { money } = useFmt();
  const { ledger, session, settings } = state;
  const { currency, unitValue } = settings;
  const isCash = settings.gameMode === 'cash';
  const bountyMode = !!settings.bountyMode && !isCash;

  const [menuId, setMenuId] = useState<string | null>(null);
  const [emojiId, setEmojiId] = useState<string | null>(null);
  const [prompt, setPrompt] = useState<Prompt | null>(null);
  const [koPickId, setKoPickId] = useState<string | null>(null); // busted player awaiting bounty attribution
  const [editId, setEditId] = useState<string | null>(null);
  /** the whole-table round: one screen of bars that always adds up */
  const [round, setRound] = useState(false);
  /** …opened by its camera button, which has already answered how to count */
  const [byPhoto, setByPhoto] = useState(false);
  /** …or the camera is on for one person, who has been tapped at the 3D table */
  const [snap, setSnap] = useState<string | null>(null);
  const [eye] = useState(canLook);
  /* A photo out of the gallery takes a moment, and the sheet may be closed meanwhile (see
     lib/scanSession): the list says how far it has got. */
  const shots = useShots();
  const photographed = ledger.filter((p) => shots[p.id] && !hasLeft(p));
  const beingCounted = photographed.filter((p) => isBusy(shots[p.id])).length;
  /** …and whether this one was asked for from outside, so the answer goes back */
  const asked = useRef(false);
  /* The request itself. Zero is "never asked", so mounting is not a request, and a
     bump opens exactly the round the card's own button opens. */
  useEffect(() => {
    if (!countRequest) return;
    asked.current = true;
    setRound(true);
  }, [countRequest]);
  /** one pile counted exactly — and which of the two instruments was asked for */
  const [count, setCount] = useState<{ id: string; ruler: boolean } | null>(null);
  // The stack being typed in right now. Entering the euro amount straight into the
  // row is the FASTEST thing at a live table, so it is the primary path; the
  // colour-by-colour tally sits one tap further in.
  const [stackId, setStackId] = useState<string | null>(null);
  // Names are read-only until tapped: a bare always-live input in every row meant a
  // stray tap while scrolling the roster silently renamed somebody.
  const [nameId, setNameId] = useState<string | null>(null);
  const [handout, setHandout] = useState<Handout | null>(null);
  // a stack typed for a player who held nothing: buy-in, or only a correction?
  const [restake, setRestake] = useState<{ id: string; amount: number } | null>(null);
  const [tableMenu, setTableMenu] = useState(false);
  const [pickPeople, setPickPeople] = useState(false);
  const confirm = useConfirm();
  /* The table one can touch, or the list there has always been: one switch, for this phone and
     for the TV it is connected to. The table needs a graphics chip, and room: with more people
     than fit round it the list takes over by itself. */
  const canTable = !noTable && chip3dSupported() && ledger.length <= TABLE_MAX;
  const asTable = canTable && !!settings.liveTable;
  useEffect(() => {
    if (!handout || !asTable) return;
    const h = window.setTimeout(() => setHandout(null), 14_000);
    return () => window.clearTimeout(h);
  }, [handout, asTable]);
  /** whoever has been tapped at the table: their row opens underneath */
  const [chosen, setChosen] = useState<string | null>(null);
  const choose = useCallback((id: string | null) => {
    setChosen(id);
    setStackId(null);
    setPrompt(null);
    setMenuId(null);
    setNameId(null);
    setEmojiId(null);
  }, []);
  const chosenPlayer = asTable ? ledger.find((p) => p.id === chosen) : undefined;
  // What the ledger looked like before the last money change, plus what to call it.
  const [undo, setUndo] = useState<{ ledger: LedgerSnapshot; label: string; move?: PotMove; broke?: { id: string; by: string } } | null>(null);
  const undoTimer = useRef<number | null>(null);
  // re-render on a slow tick so "counted 20 min ago" doesn't go stale on screen
  const [, setTick] = useState(0);
  useEffect(() => {
    const h = window.setInterval(() => setTick((n) => n + 1), 60000);
    return () => window.clearInterval(h);
  }, []);
  useEffect(() => () => { if (undoTimer.current) window.clearTimeout(undoTimer.current); }, []);

  const offerUndo = (ledgerBefore: LedgerSnapshot, label = t('roster.countSaved'), move?: PotMove, broke?: { id: string; by: string }) => {
    setUndo({ ledger: ledgerBefore, label, move, broke });
    // at the table there is one line for what has happened last, and that is what "Undo" is about
    if (asTable) setHandout(null);
    if (undoTimer.current) window.clearTimeout(undoTimer.current);
    undoTimer.current = window.setTimeout(() => setUndo(null), move || broke ? ASK_MS : UNDO_MS);
  };
  /** one stack was counted: who can the difference have come from, or gone to? */
  const move = undo?.move;
  const mover = move && ledger.find((p) => p.id === move.id);
  const partners = move && mover ? potPartners(ledger, move) : [];

  /* How current the table is — read off the OLDEST stack still in play, never the
     newest. Reporting the newest is what made counting one player at a time
     invisible: a single count flipped this line to "just now" while five stacks were
     an hour old. `null` = somebody in play has never been counted. See
     `lib/countAge.ts` for why the age is `countedAt` and not the trail. */
  const now = Date.now();
  const oldestAt = oldestCountedAt(ledger);
  const oldestAge = oldestAt === null ? null : Math.max(0, now - oldestAt);
  const stale = ledger.length > 0 && (oldestAge === null || oldestAge >= STALE_MS);
  const tableAgeText = (() => {
    if (oldestAge === null) return t('roster.neverCounted');
    if (oldestAge < 60_000) return t('roster.countedJustNow');
    const a = ageLabel(oldestAge);
    return t(a.unit === 'h' ? 'roster.oldestAgoH' : 'roster.oldestAgoMin', { n: a.n });
  })();

  /** Who is winning right now — the phone gets the same crown the TV shows. */
  const inPlayCounted = ledger.filter((p) => !p.out && (p.chips || 0) > 0);
  const leaderId = inPlayCounted.reduce<string | null>(
    (best, p) => (best === null || (p.chips || 0) > (ledger.find((x) => x.id === best)?.chips || 0) ? p.id : best),
    null,
  );
  // …and only when somebody is actually ahead: equal stacks crown nobody.
  const topChips = Math.max(0, ...inPlayCounted.map((p) => p.chips || 0));
  const contested = inPlayCounted.length > 1 && inPlayCounted.filter((p) => (p.chips || 0) === topChips).length === 1;

  /* Nine people in seat order is a scrolling exercise when you just want to see who
     is winning. Display-only — the underlying ledger order never changes, and this
     is deliberately NOT the TV's sort (see Settings.rosterSort). */
  const sortMode = settings.rosterSort ?? 'seat';
  const shown = (() => {
    if (sortMode === 'seat') return ledger;
    const key = (p: (typeof ledger)[number]) => (sortMode === 'chips' ? (p.chips || 0) * unitValue : netOf(p, unitValue));
    // whoever has left the table sinks to the bottom either way
    return [...ledger].sort((a, b) => Number(!!a.out) - Number(!!b.out) || key(b) - key(a));
  })();
  const cycleSort = () => {
    const order = ['seat', 'chips', 'profit'] as const;
    const next = order[(order.indexOf(sortMode) + 1) % order.length];
    dispatch({ type: 'UPDATE_SETTINGS', patch: { rosterSort: next } });
  };
  const sortLabel = { seat: t('roster.sortSeat'), chips: t('roster.sortChips'), profit: t('roster.sortProfit') }[sortMode];

  const totalIn = ledger.reduce((s, p) => s + (p.buyIn || 0), 0);
  const totalOut = ledger.reduce((s, p) => s + (p.cashOut || 0), 0);
  const onTable = totalIn - totalOut;
  const pool = isCash ? Math.max(0, onTable) : totalIn;
  const counted = ledger.filter((p) => !p.out).reduce((s, p) => s + (p.chips || 0), 0) * unitValue;
  const anyCounted = ledger.some((p) => !p.out && (p.chips || 0) > 0);
  const diff = counted - onTable;

  /** One-tap amounts: the buy-in first, then the usual small notes people throw in. */
  const quickAmounts = [session.buyIn, 5, 10, 20, 50]
    .filter((v, i, a) => v > 0 && a.indexOf(v) === i)
    .slice(0, 4);

  /** What a still-playing stack is worth against what they put in — the number
   *  everybody asks for mid-game and had to work out in their head. Shared with the
   *  settle-up tab so the same player can't read +€12 here and −€20 there. */
  const netNow = (p: (typeof ledger)[number]) => netOf(p, unitValue);

  // The planning player count follows the roster automatically (see the reducer),
  // so nothing here has to remember to keep the two in step.
  // Adding somebody goes through the saved-players sheet: the same six people show
  // up most weeks, and retyping them every night was the single most tedious thing
  // about setting up.
  const addPlayer = () => setPickPeople(true);

  const removePlayer = (id: string) => {
    const gone = ledger.find((p) => p.id === id);
    dispatch({ type: 'LEDGER_REMOVE', id });
    offerUndo(ledger, t('roster.undoRemoved', { name: gone?.name || '' }));
    setMenuId(null);
  };

  const closeRow = () => { setMenuId(null); setPrompt(null); };

  const photoRound = () => {
    // something left open minutes ago belongs to a table that has moved on since
    if (!beingCounted) dropOldShots(3 * 60_000);
    setByPhoto(true);
    setRound(true);
  };
  /** the camera for just these stacks */
  const photoOfOne = (id: string) => {
    if (!beingCounted) dropOldShots(3 * 60_000);
    // "photograph the stacks" means now, not what was counted a while ago
    if (!isBusy(shots[id])) dropShots([id]);
    choose(null);
    setSnap(id);
  };

  /* Android back closes whatever the row has open, innermost first, before it gets
     anywhere near leaving the app. The sheets (counting round, player sheet) register
     themselves, so they are not listed here. */
  useBackHandler(
    !!(restake || handout || koPickId || tableMenu || emojiId || stackId || prompt || menuId || nameId || chosenPlayer),
    () => {
      if (restake) setRestake(null);
      else if (handout) setHandout(null);
      else if (koPickId) setKoPickId(null);
      else if (tableMenu) setTableMenu(false);
      else if (emojiId) setEmojiId(null);
      else if (stackId) setStackId(null);
      else if (prompt) setPrompt(null);
      else if (menuId) setMenuId(null);
      else if (nameId) setNameId(null);
      else setChosen(null);
    },
  );

  /** Cash-out ADDS to the total taken off the table, so a second one later still adds up. */
  const cashOut = (id: string, amount: number) => {
    const p = ledger.find((x) => x.id === id);
    if (!p) return;
    dispatch({
      type: 'LEDGER_UPDATE',
      id,
      patch: { cashOut: (p.cashOut || 0) + amount, out: true, outAt: Date.now(), chips: undefined },
    });
    offerUndo(ledger, t('roster.undoCashOut', { name: p.name || '' }));
    haptic(18);
    closeRow();
  };

  /**
   * Buying (back) in ADDS to the total put on the table and puts them in play — and
   * hands over chips worth exactly that amount, so a €5 late buy-in is €5 of chips,
   * not a fresh full stack. The breakdown is shown so you know what to push across.
   */
  const buyIn = (id: string, amount: number) => {
    const p = ledger.find((x) => x.id === id);
    if (!p || amount <= 0) return;
    /* Built for the blinds being played NOW, not the opening ones: an hour in, a
       €40 rebuy paid out in 5s is a pile nobody can bet with. */
    const stack = handoutStack(state.denominations, session, unitValue, amount, levelIdx);
    dispatch({
      type: 'LEDGER_UPDATE',
      id,
      patch: {
        buyIn: (p.buyIn || 0) + amount,
        out: false,
        outAt: undefined,
        chips: (p.chips || 0) + moneyToUnits(amount, unitValue),
        // where this stake starts from, so the big screen can show how the CURRENT
        // money is going on its own — not only against every euro they ever put in
        stakeChips: (p.chips || 0) + moneyToUnits(amount, unitValue),
      },
    });
    offerUndo(ledger, t('roster.undoRebuy', { name: p.name || '' }));
    haptic(12);
    setHandout({
      id,
      amount,
      denoms: stack.denomsUsed.map((d) => ({ value: d.value, color: d.color, accent: d.accent, n: stack.counts[d.id] || 0 })),
    });
    closeRow();
  };

  /**
   * Type a player's stack as money. Goes through the same action a counting round
   * uses, so the trail, the sparkline, the undo offer and the single TV push all
   * behave identically — only the input is faster.
   */
  const setStackMoney = (id: string, amount: number, asCorrection = false) => {
    const p = ledger.find((x) => x.id === id);
    if (!p) return;
    /* Somebody who is out — or sitting behind nothing — cannot suddenly hold chips
       unless money went in. Typing the amount straight into the stack field looks
       like a rebuy but records none, which quietly turns €85 bought in into €40,
       and a −€40 night into +€5 on the big screen. Ask rather than guess. */
    if (!asCorrection && amount > 0 && (p.out || (p.chips || 0) === 0)) {
      setRestake({ id, amount });
      setStackId(null);
      return;
    }
    const units = moneyToUnits(Math.max(0, amount), unitValue);
    // same reason as the counting round: the trail point lands on every in-play row
    offerUndo(ledger);
    dispatch({ type: 'LEDGER_SET_CHIPS_MANY', entries: [{ id, chips: units > 0 ? units : undefined }] });
    setStackId(null);
  };

  /** Chips pushed across the table: the loser's go to the winner, and both stacks are right
   *  without anybody having counted. Whoever has nothing left is asked about at once. */
  const pushPot = (from: string, to: string, units: number) => {
    const a = ledger.find((p) => p.id === from);
    const b = ledger.find((p) => p.id === to);
    if (!a || !b) return;
    dispatch({ type: 'LEDGER_POT', from, to, units });
    haptic([10, 40, 16]);
    const broke = (a.chips || 0) - units < 0.5;
    offerUndo(
      ledger,
      t(broke ? 'pot.broke' : 'pot.done', { amount: money(units * unitValue, currency), from: a.name || 'Player', to: b.name || 'Player', who: a.name || 'Player' }),
      undefined,
      broke ? { id: from, by: to } : undefined,
    );
  };
  /** out of the game, and the bounty goes to whoever has just taken the last chips */
  const leaveBroke = (id: string, by: string) => {
    const p = ledger.find((x) => x.id === id);
    const before = undo?.ledger ?? ledger;
    dispatch({ type: 'LEDGER_UPDATE', id, patch: { out: true, outAt: Date.now(), chips: undefined } });
    if (bountyMode) {
      const w = ledger.find((x) => x.id === by);
      if (w) dispatch({ type: 'LEDGER_UPDATE', id: by, patch: { knockouts: (w.knockouts || 0) + 1 } });
    }
    haptic([14, 60, 14]);
    offerUndo(before, t('roster.undoBust', { name: p?.name || '' }));
  };

  /** out of a tournament; with bounties the next question is who did it */
  const markOut = (p: (typeof ledger)[number]) => {
    dispatch({ type: 'LEDGER_UPDATE', id: p.id, patch: { out: true, outAt: Date.now(), chips: undefined } });
    offerUndo(ledger, t('roster.undoBust', { name: p.name || '' }));
    haptic([14, 60, 14]);
    setKoPickId(bountyMode ? p.id : null);
    setMenuId(null);
  };

  /** One player: what is said about them and what can be done with them. A row of the list,
   *  and the card that opens under the table for whoever has been tapped there. */
  const row = (p: (typeof ledger)[number], dock = false) => {
    const gone = !!p.out;
    const cashedOut = (p.cashOut || 0) > 0;
    /* Passive by design: a row says how old its own stack figure is only
       once that figure has gone stale, so a table counted a moment ago
       carries no age text at all and the ages surface one at a time as
       the night goes on. Nothing here is tappable — counting a player is
       already one tap on the stack itself. */
    const rowAge = rowAgeOf(p, now);
    const rowAgeText = (() => {
      if (rowAge === 'hidden') return null;
      if (rowAge === 'never') return t('roster.rowNeverCounted');
      const a = ageLabel(rowAge);
      return t(a.unit === 'h' ? 'roster.rowAgeH' : 'roster.rowAgeMin', { n: a.n });
    })();
    const net = (p.cashOut || 0) - (p.buyIn || 0);
    /** nothing is being asked about them right now: under the table there is room for one thing */
    const idle = stackId !== p.id && !prompt && restake?.id !== p.id;
    return (
      <div className={`pr-row ${gone ? 'is-out' : ''}`} key={p.id} data-pid={p.id}>
        <div className="pr-top">
          <button
            type="button"
            className="pr-emoji"
            onClick={() => setEmojiId(emojiId === p.id ? null : p.id)}
            aria-label={t('roster.avatar')}
          >
            {p.emoji || '🙂'}
          </button>
          {nameId === p.id ? (
            <input
              className="ledger-name pr-name"
              value={p.name}
              placeholder={t('roster.name')}
              autoFocus
              onFocus={(e) => e.currentTarget.select()}
              onBlur={() => setNameId(null)}
              onKeyDown={(e) => {
                // close on the key itself as well as on blur: an Android soft
                // keyboard's "done" does not always blur the field
                if (e.key === 'Enter' || e.key === 'Escape') {
                  e.currentTarget.blur();
                  setNameId(null);
                }
              }}
              onChange={(e) => dispatch({ type: 'LEDGER_UPDATE', id: p.id, patch: { name: e.target.value } })}
            />
          ) : (
            <button
              type="button"
              // the chip leader is marked ON the name (weight + accent), not with a
              // crown beside it: that shifted the name sideways and read as just
              // another player emoji
              className={`pr-name-btn${leaderId === p.id && contested ? ' leader' : ''}`}
              onClick={() => setNameId(p.id)}
              aria-label={t('roster.editName')}
              title={leaderId === p.id && contested ? t('roster.leader') : undefined}
            >
              {p.name || t('roster.name')}
            </button>
          )}
          {bountyMode && (p.knockouts || 0) > 0 && <span className="pr-ko">🎯{p.knockouts}</span>}
          {dock ? (
            <button type="button" className="icon-btn pr-more" onClick={() => choose(null)} aria-label={t('count.close')}>
              <IconClose size={18} />
            </button>
          ) : (
            <button
              type="button"
              className={`icon-btn pr-more ${menuId === p.id ? 'active' : ''}`}
              onClick={() => { setMenuId(menuId === p.id ? null : p.id); setPrompt(null); }}
              aria-label={t('roster.more')}
            >
              <IconMore size={18} />
            </button>
          )}
        </div>

        {emojiId === p.id && (
          <EmojiPicker
            value={p.emoji}
            onPick={(emoji) => {
              dispatch({ type: 'LEDGER_UPDATE', id: p.id, patch: { emoji } });
              setEmojiId(null);
            }}
          />
        )}

        <div className="pr-stats">
          <span className="pr-in">
            <span className="pr-k">{t('roster.boughtIn')}</span> {money(p.buyIn || 0, currency)}
            {cashedOut && <> · <span className="pr-k">{t('roster.out')}</span> {money(p.cashOut, currency)}</>}
          </span>
          {gone ? (
            <span className="pr-stack is-result">
              <b className={net >= 0 ? 'pos' : 'neg'}>{net >= 0 ? '+' : ''}{money(net, currency)}</b>
              {!cashedOut && <span className="pr-k">{t('roster.busted')}</span>}
            </span>
          ) : (
            <>
              {settings.showTrend !== false && (p.chipHistory?.length ?? 0) > 1 && (
                <Sparkline
                  className="pr-spark"
                  points={netTrail(p.chipHistory, p.chips, breakEven(p, unitValue))}
                  baseline={0}
                />
              )}
              {/* the stack and what it means, one target: tap to correct it */}
              <button
                className={`pr-stack ${stackId === p.id ? 'active' : ''}`}
                onClick={() => { setStackId(stackId === p.id ? null : p.id); setPrompt(null); setMenuId(null); }}
                title={t('roster.stackEditHint')}
              >
                <b>{p.chips || p.chips === 0 ? money(p.chips * unitValue, currency) : '—'}</b>
                {(p.chips || 0) > 0 || p.chips === 0 ? (
                  <span className={`pr-net ${netNow(p) >= 0 ? 'pos' : 'neg'}`}>
                    {netNow(p) >= 0 ? '+' : ''}{money(netNow(p), currency)}
                  </span>
                ) : (
                  <span className="pr-k">{t('roster.stack')}</span>
                )}
              </button>
              <button
                className="btn btn-ghost btn-sm pr-rebuy"
                onClick={() => buyIn(p.id, session.buyIn)}
                title={t('roster.rebuy')}
              >
                +{money(session.buyIn, currency)}
              </button>
            </>
          )}
        </div>

        {rowAgeText && <div className="pr-row-age">{rowAgeText}</div>}

        {idle && dock && (
          <div className="lt-acts">
            {!gone && eye && (
              <button className="btn btn-primary lt-photo" onClick={() => photoOfOne(p.id)}>
                <IconCamera size={21} /> {t('table3d.photo')}
              </button>
            )}
            <button className={`btn ${gone ? 'btn-primary' : 'btn-ghost'}`} onClick={() => setPrompt({ id: p.id, kind: 'rebuy' })}>
              {gone ? t('roster.buyBackIn') : t('roster.addBuyIn')}
            </button>
            {!gone && <button className="btn btn-ghost" onClick={() => setPrompt({ id: p.id, kind: 'cashout' })}>{t('roster.cashOut')}</button>}
            {!gone && !isCash && <button className="btn btn-ghost" onClick={() => markOut(p)}>{t('roster.markOut')}</button>}
            <button className={`btn btn-ghost lt-more${menuId === p.id ? ' is-on' : ''}`} onClick={() => setMenuId(menuId === p.id ? null : p.id)} aria-expanded={menuId === p.id} aria-label={t('roster.more')}>
              <IconMore size={20} />
            </button>
          </div>
        )}

        {menuId === p.id && (idle || !dock) && (
          <div className="pr-menu">
            <button className="btn btn-ghost btn-sm" onClick={(e) => morph(() => { setEditId(p.id); closeRow(); }, e.currentTarget.closest('.pr-row'), 'player-card')}>
              ✏️ {t('roster.edit')}
            </button>
            {/* Somebody who wandered in and got typed by hand — keep them
                so next week they are one tap in the picker. */}
            {!p.personId && (p.name || '').trim() && (
              <button
                className="btn btn-ghost btn-sm"
                onClick={() => {
                  dispatch({ type: 'PERSON_SAVE', person: { name: p.name, emoji: p.emoji } });
                  closeRow();
                }}
              >
                ⭐ {t('roster.saveToPeople')}
              </button>
            )}
            {!dock && <button
              className={`btn btn-sm ${prompt?.id === p.id && prompt.kind === 'rebuy' ? 'btn-primary' : 'btn-ghost'}`}
              onClick={() => setPrompt(prompt?.id === p.id && prompt.kind === 'rebuy' ? null : { id: p.id, kind: 'rebuy' })}
            >
              {gone ? t('roster.buyBackIn') : t('roster.addBuyIn')}
            </button>}
            {!dock && !gone && (
              <button
                className={`btn btn-sm ${prompt?.id === p.id && prompt.kind === 'cashout' ? 'btn-primary' : 'btn-ghost'}`}
                onClick={() => setPrompt(prompt?.id === p.id && prompt.kind === 'cashout' ? null : { id: p.id, kind: 'cashout' })}
              >
                {t('roster.cashOut')}
              </button>
            )}
            {!dock && !isCash && !gone && (
              <button className="btn btn-ghost btn-sm" onClick={() => markOut(p)}>{t('roster.markOut')}</button>
            )}
            <button
              className="btn btn-ghost btn-sm"
              onClick={() => {
                dispatch({ type: 'LEDGER_RESET_PLAYER', id: p.id });
                closeRow();
              }}
            >
              <IconReset size={16} /> {t('roster.resetPlayer')}
            </button>
            <div className="spacer" />
            <button
              className="icon-btn danger"
             
              onClick={() => removePlayer(p.id)}
              aria-label={t('roster.remove')}
            >
              <IconTrash size={14} />
            </button>
          </div>
        )}

        {stackId === p.id && (
          <StackPrompt
            label={t('roster.stackOf', { name: p.name || 'Player' })}
            currency={currency}
            value={p.chips ? Math.round(p.chips * unitValue * 100) / 100 : 0}
            buyInLabel={t('count.buyInQuick')}
            buyIn={Math.max(0, (p.buyIn || 0) - (p.cashOut || 0)) || session.buyIn}
            quick={quickAmounts}
            confirmLabel={t('count.save')}
            byColourLabel={t('roster.byColour')}
            rulerLabel={t('roster.measure')}
            onByColour={() => { setStackId(null); setCount({ id: p.id, ruler: false }); }}
            onRuler={() => { setStackId(null); setCount({ id: p.id, ruler: true }); }}
            onCancel={() => setStackId(null)}
            onConfirm={(v) => setStackMoney(p.id, v)}
          />
        )}

        {restake?.id === p.id && (
          <div className="pr-restake">
            <div className="pr-restake-q">
              {t('roster.restakeAsk', {
                name: p.name || 'Player',
                amount: money(restake.amount, currency),
              })}
            </div>
            <div className="pr-restake-btns">
              <button
                className="btn btn-primary btn-sm"
                onClick={() => {
                  const { id, amount } = restake;
                  setRestake(null);
                  buyIn(id, amount);
                }}
              >
                {t('roster.restakeBuyIn', { amount: money(restake.amount, currency) })}
              </button>
              <button
                className="btn btn-ghost btn-sm"
                onClick={() => {
                  const { id, amount } = restake;
                  setRestake(null);
                  setStackMoney(id, amount, true);
                }}
              >
                {t('roster.restakeCorrect')}
              </button>
            </div>
          </div>
        )}

        {prompt?.id === p.id && (
          <AmountPrompt
            label={
              prompt.kind === 'cashout'
                ? t('roster.cashOutPrompt', { name: p.name || 'Player' })
                : t('roster.buyInPrompt', { name: p.name || 'Player' })
            }
            currency={currency}
            defaultValue={
              prompt.kind === 'cashout'
                ? p.chips
                  ? Math.round(p.chips * unitValue * 100) / 100
                  : p.buyIn || 0
                : session.buyIn
            }
            confirmLabel={t('roster.confirm')}
            quick={quickAmounts}
            onCancel={() => setPrompt(null)}
            onConfirm={(v) => (prompt.kind === 'cashout' ? cashOut(p.id, v) : buyIn(p.id, v))}
          />
        )}

        {handout?.id === p.id && (
          <div className="pr-handout">
            <div className="pr-handout-h">
              {t('roster.handOver', { amount: money(handout.amount, currency) })}
              <button className="btn btn-ghost btn-sm" onClick={() => setHandout(null)}>{t('roster.gotIt')}</button>
            </div>
            <div className="pr-handout-chips">
              {handout.denoms.map((d) => (
                <span className="pr-handout-chip" key={d.value}>
                  <span className="cr-swatch" style={{ background: d.color, borderColor: d.accent }} />
                  {d.n}× {d.value}
                </span>
              ))}
            </div>
          </div>
        )}

        {koPickId === p.id && (
          <div className="ko-pick">
            <div className="faint" style={{ fontSize: 'var(--text-caption)' }}>{t('table.koPrompt', { name: p.name || 'Player' })}</div>
            <div className="ko-pick-grid">
              {ledger.filter((o) => o.id !== p.id && !o.out).map((o) => (
                <button
                  key={o.id}
                  className="btn btn-ghost btn-sm"
                  onClick={() => {
                    dispatch({ type: 'LEDGER_UPDATE', id: o.id, patch: { knockouts: (o.knockouts || 0) + 1 } });
                    setKoPickId(null);
                  }}
                >
                  {o.emoji ? `${o.emoji} ` : ''}{o.name || 'Player'}
                </button>
              ))}
              <button className="btn btn-ghost btn-sm ko-skip" onClick={() => setKoPickId(null)}>{t('table.koSkip')}</button>
            </div>
          </div>
        )}
      </div>
    );
  };

  /* The pieces both views are made of. */
  const emptyStart = (
    <>
      <div className="empty" style={{ paddingBottom: 12 }}>{t('roster.empty')}</div>
      {/* One tap for the usual crowd — the fastest possible start to a night. */}
      {state.lastLineup.length > 0 && (
        <button className="btn btn-primary btn-block" onClick={() => dispatch({ type: 'LEDGER_SEAT_LINEUP' })}>
          {t('roster.lastLineup')}
          <span className="pr-lineup-names">{state.lastLineup.map((l) => l.name).join(' · ')}</span>
        </button>
      )}
      <button
        className={`btn btn-block ${state.lastLineup.length ? 'btn-ghost mt8' : 'btn-primary'}`}
        onClick={addPlayer}
      >
        <IconPlus size={16} /> {t('roster.addPlayers')}
      </button>
      <button
        className="btn btn-ghost btn-block btn-sm mt8"
        onClick={() => dispatch({ type: 'LEDGER_ADD_MANY', n: session.playerCount })}
      >
        {t('roster.startWith', { n: session.playerCount })}
      </button>
    </>
  );
  const photoBar = photographed.length > 0 && !round && !snap && (
    <button className="ph-strip-bar" onClick={() => { setByPhoto(true); setRound(true); }}>
      {beingCounted ? <IconCamera size={20} /> : <IconCheck size={20} />}
      <span role="status">
        {beingCounted
          ? t('scan.stripBusy', { done: photographed.length - beingCounted, total: photographed.length })
          : t('scan.stripDone')}
      </span>
      <em>{t('scan.look')}</em>
    </button>
  );
  const under = (
    <>
      <div className="pr-actions">
        <button className="btn btn-ghost btn-sm" onClick={addPlayer}>
          <IconPlus size={15} /> {t('roster.addPlayer')}
        </button>
        {/* Never the primary button any more. Walking the table is an event that
            stops the game, so the screen asking for it is the reason it never
            happens; the round stays available and stops being the suggestion. */}
        <button className="btn btn-sm btn-ghost" onClick={() => { setByPhoto(false); setRound(true); }}>
          🧮 {t('roster.countRound')}
        </button>
        <button
          className={`icon-btn ${tableMenu ? 'active' : ''}`}
          style={{ flex: 'none' }}
          onClick={() => setTableMenu((v) => !v)}
          aria-label={t('roster.tableActions')}
        >
          <IconReset size={18} />
        </button>
      </div>

      {tableMenu && (
        <div className="pr-table-menu">
          <button
            className="btn btn-ghost btn-sm"
            onClick={() => {
              dispatch({ type: 'LEDGER_SET_ALL_CHIPS', chips: moneyToUnits(session.buyIn, unitValue) });
              setTableMenu(false);
            }}
          >
            {t('roster.allToBuyIn', { amount: money(session.buyIn, currency) })}
          </button>
          <button
            className="btn btn-ghost btn-sm"
            onClick={() => {
              dispatch({ type: 'LEDGER_CLEAR_CHIPS' });
              setTableMenu(false);
            }}
          >
            {t('roster.clearStacks')}
          </button>
          <button
            className="btn btn-ghost btn-sm"
            onClick={() => {
              confirm.ask({
                text: t('roster.resetTableConfirm'),
                confirmLabel: t('roster.resetTable'),
                onYes: () => dispatch({ type: 'LEDGER_RESET_ALL' }),
              });
              setTableMenu(false);
            }}
          >
            <IconReset size={16} /> {t('roster.resetTable')}
          </button>
          <button
            className="btn btn-ghost btn-sm"
            onClick={() => {
              dispatch({ type: 'UPDATE_SETTINGS', patch: { showTrend: settings.showTrend === false } });
              setTableMenu(false);
            }}
          >
            {settings.showTrend !== false ? '✓ ' : ''}{t('roster.trendLine')}
          </button>
          <button
            className="btn btn-ghost btn-sm danger-text"
            onClick={() => {
              confirm.ask({
                text: t('roster.newNightConfirm'),
                confirmLabel: t('roster.newNight'),
                danger: true,
                amount: {
                  label: t('newNight.buyIn'),
                  initial: 10,
                  currency: currency,
                  quick: [5, 10, 20, 50],
                },
                onYes: (buyIn) => {
                  dispatch({ type: 'LEDGER_CLEAR', buyIn });
                  resetLocalClock(settings.minutesPerLevel);
                },
              });
              setTableMenu(false);
            }}
          >
            {t('roster.newNight')}
          </button>
        </div>
      )}

      <div className={`pr-age ${stale ? 'is-stale' : ''}`}>{tableAgeText}</div>

      <div className="pr-totals">
        <span>{isCash ? t('table.onTablePool') : t('table.poolTotal')} <b>{money(pool, currency)}</b></span>
        {/* In a tournament the pool is everything bought in, but a cash-out means less
            than that is still in front of the players — spell the basis out. */}
        {anyCounted && Math.abs(pool - onTable) > 0.005 && (
          <span>{t('roster.onTable')} <b>{money(onTable, currency)}</b></span>
        )}
        {anyCounted && (
          <>
            <span>{t('roster.counted')} <b>{money(counted, currency)}</b></span>
            <span className={Math.abs(diff) < 0.005 ? 'faint' : diff > 0 ? 'pos' : 'neg'}>
              {diff > 0 ? '+' : ''}{money(diff, currency)}
            </span>
          </>
        )}
      </div>
    </>
  );
  /** the chips to push across after a buy-in at the table: said once, then out of the way */
  const handoutFor = handout && ledger.find((p) => p.id === handout.id);

  const undoButton = undo && (
    <button
      className="btn btn-ghost btn-sm"
      onClick={() => {
        dispatch({ type: 'LEDGER_RESTORE', ledger: undo.ledger });
        setHandout(null);
        setUndo(null);
      }}
    >
      {t('roster.undo')}
    </button>
  );
  /** what has just happened, who else it concerns, and the way back */
  const undoLine = undo && (
    <>
      <span>
        {move && mover && partners.length
          ? t(move.units > 0 ? 'pot.from' : 'pot.to', { name: mover.name || 'Player', amount: money(Math.abs(move.units) * unitValue, currency) })
          : undo.label}
      </span>
      {move && mover && partners.length > 0 && (
        <div className="pot-who">
          {partners.map((p) => (
            <button
              key={p.id}
              className="btn btn-ghost btn-sm"
              onClick={() => {
                const chips = afterPot(p, move);
                dispatch({ type: 'LEDGER_SET_CHIPS_MANY', entries: [{ id: p.id, chips: chips > 0 ? chips : undefined, pile: p.pile }], since: move.since });
                const [from, to] = move.units > 0 ? [p, mover] : [mover, p];
                offerUndo(undo.ledger, t('pot.done', { amount: money(Math.abs(move.units) * unitValue, currency), from: from.name || 'Player', to: to.name || 'Player' }));
              }}
            >
              {p.emoji ? `${p.emoji} ` : ''}{p.name || 'Player'}
            </button>
          ))}
          <button className="btn btn-ghost btn-sm pot-skip" onClick={() => offerUndo(undo.ledger, undo.label)}>{t('pot.skip')}</button>
        </div>
      )}
      {undo.broke && (
        <div className="pot-who">
          <button className="btn btn-primary btn-sm" onClick={() => buyIn(undo.broke!.id, session.buyIn)}>
            {t('pot.again', { amount: money(session.buyIn, currency) })}
          </button>
          <button className="btn btn-ghost btn-sm" onClick={() => leaveBroke(undo.broke!.id, undo.broke!.by)}>{t('roster.markOut')}</button>
        </div>
      )}
      {undoButton}
    </>
  );

  return (
    <>
      <div className={`section-label${asTable ? ' pr-head' : ''}`}>
        {t('roster.title')}
        {canTable && (
          <button
            type="button"
            role="switch"
            className="pr-3d"
            aria-checked={asTable}
            aria-label={t('table3d.switch')}
            onClick={() => {
              choose(null);
              haptic(10);
              dispatch({ type: 'UPDATE_SETTINGS', patch: { liveTable: !asTable } });
            }}
          >
            3D<i aria-hidden />
          </button>
        )}
        {/* Up here and not among the buttons under the list: with five at the table those
            are off the screen, and this is the one that is wanted in the middle of a game. */}
        {ledger.length > 0 ? (
          <button className="pr-cam" onClick={photoRound} aria-label={t('scan.title')}>
            <IconCamera size={18} /> {t('scan.short')}
          </button>
        ) : asTable ? null : (
          <span className="hint">{t('roster.hint')}</span>
        )}
        {ledger.length > 3 && !asTable && (
          <button className="pr-sort hint" onClick={cycleSort} aria-label={t('roster.sort')}>
            <IconSort size={14} /> {sortLabel}
          </button>
        )}
      </div>

      {asTable ? (
        <div className="lt-wrap">
          {ledger.length > 0 && photoBar}
          <LiveTable
            selected={chosenPlayer?.id ?? null}
            onSelect={choose}
            onBuyIn={buyIn}
            onPot={pushPot}
            onCashOut={cashOut}
            onSwap={(a, b) => {
              dispatch({ type: 'LEDGER_SWAP_SEATS', a, b });
              haptic([8, 30, 8]);
            }}
            onSeat={(id, buyInFor) => dispatch({ type: 'LEDGER_SEAT_PEOPLE', ids: [id], buyIn: buyInFor })}
            onSeatLineup={() => dispatch({ type: 'LEDGER_SEAT_LINEUP' })}
            onBuyInChange={(v) => dispatch({ type: 'UPDATE_SESSION', patch: { buyIn: v } })}
            onPeople={addPlayer}
            onFail={() => onNoTable?.()}
            levelIdx={levelIdx ?? 0}
            onLevel={onLevel}
            dock={chosenPlayer ? <div className="pr-list">{row(chosenPlayer, true)}</div> : null}
            note={
              undo || handoutFor ? (
                <div className={`lt-note-in${undo?.broke || partners.length ? ' is-asking' : ''}`}>
                  {handout && handoutFor && !undo?.broke ? (
                    <>
                      <span className="lt-handout">
                        {t('table3d.handover', { name: handoutFor.name || 'Player', amount: money(handout.amount, currency) })}
                        <span className="lt-handout-chips">
                          {handout.denoms.map((d) => (
                            <i key={d.value}>
                              <span className="cr-swatch" style={{ background: d.color, borderColor: d.accent }} />
                              {d.n}×{d.value}
                            </i>
                          ))}
                        </span>
                      </span>
                      {undo ? undoButton : <button className="btn btn-ghost btn-sm" onClick={() => setHandout(null)}>{t('roster.gotIt')}</button>}
                    </>
                  ) : (
                    undoLine
                  )}
                </div>
              ) : null
            }
          />
          {ledger.length > 0 && <div className="lt-under">{under}</div>}
        </div>
      ) : (
        <div className="card">
          {ledger.length === 0 ? (
            emptyStart
          ) : (
            <>
              {photoBar}
              <div className="pr-list">{shown.map((p) => row(p))}</div>
              {under}
            </>
          )}
        </div>
      )}

      {confirm.node}
      {round && (
        <CountRound
          key={byPhoto ? 'photo' : 'ask'} // a result coming in takes over whatever round is open
          levelIdx={levelIdx}
          start={byPhoto ? 'photo' : undefined}
          onClose={() => {
            setRound(false);
            if (asked.current) {
              asked.current = false;
              onCountClosed?.();
            }
          }}
          onUndoable={offerUndo}
        />
      )}
      {snap && (
        <CountRound
          only={snap}
          levelIdx={levelIdx}
          onClose={() => setSnap(null)}
          onUndoable={offerUndo}
          onOther={() => { setSnap(null); choose(snap); setStackId(snap); }}
        />
      )}
      {count && (
        <CountStack
          playerId={count.id}
          levelIdx={levelIdx}
          startMode="colours"
          startRuler={count.ruler}
          onClose={() => setCount(null)}
          onUndoable={offerUndo}
        />
      )}
      {pickPeople && <PeoplePicker onClose={() => setPickPeople(false)} />}
      {editId && (
        <PlayerSheet
          playerId={editId}
          onClose={() => morphBack(() => setEditId(null), () => document.querySelector(`.pr-row[data-pid="${editId}"]`), 'player-card')}
        />
      )}

      {undo && !asTable && (
        <div className={`snackbar ${partners.length || undo.broke ? 'is-asking' : ''}`} role="status">{undoLine}</div>
      )}
    </>
  );
}

/** Inline "how much?" row used for both cash-outs and (re-)buy-ins. */
function AmountPrompt({
  label,
  currency,
  defaultValue,
  confirmLabel,
  quick,
  onConfirm,
  onCancel,
}: {
  label: string;
  currency: string;
  defaultValue: number;
  confirmLabel: string;
  quick: number[];
  onConfirm: (amount: number) => void;
  onCancel: () => void;
}) {
  const { money, field } = useFmt();
  const [value, setValue] = useState(field(defaultValue || 0));
  const submit = () => onConfirm(Math.max(0, parseMoney(value)));
  /** taps ADD up, so 5 + 5 + 10 is three taps and no typing */
  const add = (n: number) => setValue(field(parseMoney(value) + n));

  return (
    <div className="pr-cashout">
      <div className="faint" style={{ fontSize: 'var(--text-caption)' }}>{label}</div>
      <div className="quick-row">
        {quick.map((n) => (
          <button key={n} type="button" className="quick-chip" onClick={() => add(n)}>
            +{money(n, currency)}
          </button>
        ))}
        <button type="button" className="quick-chip" onClick={() => setValue('')}>C</button>
      </div>
      <div className="input-affix" style={{ marginTop: 6 }}>
        <span className="affix">{currency}</span>
        <input
          className="input"
          type="text"
          inputMode="decimal"
          autoFocus
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') submit();
            if (e.key === 'Escape') onCancel();
          }}
        />
        <button className="btn btn-primary btn-sm" style={{ margin: 4 }} onClick={submit}>
          {confirmLabel}
        </button>
      </div>
    </div>
  );
}

/**
 * The stack, typed as money. This is the PRIMARY way a stack gets updated during a
 * game: you glance at the pile, type "47", done. The colour-by-colour tally is one
 * tap away for when someone wants it exact.
 *
 * The quick chips ADD (so 20 + 20 + 5 is three taps), except "= buy-in", which SETS
 * — it answers "they're still on their starting stack", which is a total, not a
 * top-up.
 */
function StackPrompt({
  label,
  currency,
  value,
  buyIn,
  buyInLabel,
  quick,
  confirmLabel,
  byColourLabel,
  rulerLabel,
  onByColour,
  onRuler,
  onConfirm,
  onCancel,
}: {
  label: string;
  currency: string;
  value: number;
  buyIn: number;
  buyInLabel: string;
  quick: number[];
  confirmLabel: string;
  byColourLabel: string;
  rulerLabel: string;
  onByColour: () => void;
  onRuler: () => void;
  onConfirm: (amount: number) => void;
  onCancel: () => void;
}) {
  const { money, field } = useFmt();
  const [text, setText] = useState(field(value || 0));
  const submit = () => onConfirm(Math.max(0, parseMoney(text)));
  const add = (n: number) => setText(field(parseMoney(text) + n));

  return (
    <div className="pr-stackedit">
      <div className="faint" style={{ fontSize: 'var(--text-caption)' }}>{label}</div>
      <div className="quick-row">
        {buyIn > 0 && (
          <button type="button" className="quick-chip is-set" onClick={() => setText(field(buyIn))}>
            {buyInLabel}
          </button>
        )}
        {quick.map((n) => (
          <button key={n} type="button" className="quick-chip" onClick={() => add(n)}>
            +{money(n, currency)}
          </button>
        ))}
        <button type="button" className="quick-chip" onClick={() => setText('')}>C</button>
      </div>
      <div className="input-affix" style={{ marginTop: 6 }}>
        <span className="affix">{currency}</span>
        <input
          className="input"
          type="text"
          inputMode="decimal"
          autoFocus
          value={text}
          onFocus={(e) => e.currentTarget.select()}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') submit();
            if (e.key === 'Escape') onCancel();
          }}
        />
        <button className="btn btn-primary btn-sm" style={{ margin: 4 }} onClick={submit}>
          {confirmLabel}
        </button>
      </div>
      {/* The two exact ways out of an estimate, both one tap from here. The ruler
          used to be four taps and a mode switch further in — down inside the colour
          tally, on a row you had to find first — which is a long way to walk for the
          faster of the two instruments. */}
      <div className="pr-exact">
        <button className="btn btn-ghost btn-sm" onClick={onByColour}>
          🧮 {byColourLabel}
        </button>
        <button className="btn btn-ghost btn-sm" onClick={onRuler}>
          📏 {rulerLabel}
        </button>
      </div>
    </div>
  );
}

/* Wrapped in `memo` because its only prop is the blind level: the Table tab repaints
   once a second while the blind clock runs, and without this every tick rebuilt this
   whole subtree for a countdown that lives somewhere else entirely. The level changes
   once every twenty minutes, so it costs nothing. Store changes still reach it — it
   reads the store itself, and context goes straight past `memo`. */
export default memo(PlayerRoster);
