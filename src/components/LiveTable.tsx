import { memo, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { useStore } from '../store';
import { useFmt, useT } from '../lib/i18n';
import { moneyToUnits } from '../lib/distribution';
import { handoutStack, liveBaseValue } from '../lib/startingStack';
import { chipsFor, type ChipCount } from '../lib/chipPiles';
import { BANK, flowsBetween } from '../lib/chipFlows';
import { layTable, plateOf, project, unproject, CASE_D, CASE_GAP, CASE_Y, HAND_Y, printZ, RAIL_H, RAIL_W, TABLE_MAX, TOKEN_R } from '../lib/tableFit';
import { toRound, type TableHand } from '../lib/tableHand';
import { useHandPost } from '../lib/useHand';
import { carryText } from '../lib/carryText';
import { tablePrint } from '../lib/tablePrint';
import { hasLeft } from '../lib/left';
import { usePops } from '../lib/usePops';
import { useLight } from '../lib/useLight';
import { haptic } from '../lib/platform';
import { useBackHandler } from '../lib/backHandler';
import { lookOf } from '../table3d/looks';
import { useRound } from '../table3d/useRound';
import { useTableScene } from '../table3d/useTableScene';
import type { TableScene } from '../table3d/scene';
import { IconChevron, IconPlus } from './Icons';
import MoneyInput from './MoneyInput';
import PlateText from './PlateText';
import type { LedgerPlayer, Person } from '../types';

/** a finger that has moved this far means to drag, not to tap */
const DRAG_PX = 9;
/** the chips hang above the finger, or it would hide them */
const LIFT_PX = 44;
/** how long a finger rests on a face before it is picked up to change places */
const HOLD_MS = 420;

type Ask = { kind: 'pot'; from: string; to: string } | { kind: 'leave'; from: string };

interface Drag {
  from: string;
  x: number;
  y: number;
  id: number;
  live: boolean;
  /** a face is being moved, not chips */
  seat: boolean;
  over: string | null;
  hold: number | null;
}

/**
 * The table, as it stands in front of everybody: who sits where, with how much.
 *
 * One gesture does everything the money side of a night consists of, and it is the one the
 * hands at the table make anyway: **chips are pushed to where they go.** Out of the case to
 * a player is a buy-in, from one player to another is a pot, from a player back into the
 * case is a cash-out. A tap on a player opens what the list has always had for them.
 *
 * The picture is 3D (table3d/scene.ts, loaded on first use), everything with letters and
 * everything a finger can hit is HTML on top of it, placed by the same numbers
 * (lib/tableFit). Nothing here decides about money: every gesture ends in the handlers the
 * list uses too (PlayerRoster), so "Undo", the trail and the television are the same.
 *
 * A television that is connected shows the same table (components/TvTableLive), and hears of
 * the chips already while they hang on the finger (lib/tableHand).
 */
function LiveTable({
  selected,
  onSelect,
  onBuyIn,
  onPot,
  onCashOut,
  onSwap,
  onSeat,
  onSeatLineup,
  onBuyInChange,
  onPeople,
  onFail,
  levelIdx,
  onLevel,
  dock,
  note,
}: {
  selected: string | null;
  onSelect: (id: string | null) => void;
  onBuyIn: (id: string, amount: number) => void;
  onPot: (from: string, to: string, units: number) => void;
  onCashOut: (id: string, amount: number) => void;
  onSwap: (a: string, b: string) => void;
  /** somebody saved sits down, with this buy-in */
  onSeat: (personId: string, amount: number) => void;
  /** everybody who was here last time */
  onSeatLineup: () => void;
  /** a table that is still empty: this is tonight's buy-in */
  onBuyInChange: (amount: number) => void;
  /** the full sheet: new names, payment details, taking somebody off the list */
  onPeople: () => void;
  /** this device cannot draw it */
  onFail: () => void;
  levelIdx: number;
  /** blinds by hand (cash game without a clock); absent when a clock moves them */
  onLevel?: (delta: number) => void;
  /** what the list has for the chosen player */
  dock?: ReactNode;
  /** what has just happened, and the way back; above the case, which stays free */
  note?: ReactNode;
}) {
  const { state } = useStore();
  const t = useT();
  const { money } = useFmt();
  const { ledger, session, settings, denominations } = state;
  const { currency, unitValue: unit } = settings;
  const isCash = settings.gameMode === 'cash';

  /* ---- the picture ---- */
  const light = useLight();
  const lookId = lookOf(settings.skin, light);
  const calm = settings.chipAnim === 'off' || (typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const lands = useRef(0);
  const { box, canvas, scene, size, ready } = useTableScene(
    lookId,
    {
      // every chip that touches down is felt, as long as there are not too many at once
      onLand: () => {
        const now = performance.now();
        if (now - lands.current < 45) return;
        lands.current = now;
        haptic(4);
      },
    },
    onFail,
  );
  useEffect(() => scene.current?.setCalm(calm), [calm, ready, scene]);
  useTilt(box, scene, ready && !calm);

  /* ---- who sits where ---- */
  const n = ledger.length;
  const laid = useMemo(() => (size.w ? layTable(size.w, size.h, n) : null), [size, n]);
  const s0 = laid?.s ?? 1;
  const least = isCash ? 0 : liveBaseValue(denominations, session, levelIdx);
  const { fit, seats, caseAt, base, kinds, caseKinds, leader, players } = useRound(ledger, denominations, session, unit, laid, { least });
  /** ...and that place in the window */
  const chipPx = useMemo(() => new Map(players.map((p) => [p.id, fit ? project(fit, { ...p.at, y: 0.6 }) : { x: 0, y: 0 }])), [players, fit]);

  /* ---- hand it to the picture, with the story of what has just travelled ---- */
  const before = useRef<typeof ledger | null>(null);
  const shown = useRef<TableScene | null>(null);
  useEffect(() => {
    const s = scene.current;
    if (!s || !ready || !fit) return;
    const fresh = shown.current !== s;
    s.setCalm(calm);
    s.setChips(caseKinds);
    s.setFit(fit, seats, caseAt, window.devicePixelRatio || 1);
    const flows = fresh || !before.current ? [] : flowsBetween(before.current, ledger, unit);
    s.setTable(players, flows, { intro: fresh });
    before.current = ledger;
    shown.current = s;
  }, [ready, fit, seats, caseAt, players, caseKinds, ledger, unit, calm, scene]);

  const next = session.blindLevels[levelIdx + 1];
  const pool = ledger.reduce((s, p) => s + (p.buyIn || 0) - (isCash ? p.cashOut || 0 : 0), 0);
  const timed = !onLevel;
  const print = useMemo(() => {
    const p = tablePrint(t, session.blindLevels, levelIdx, timed);
    const foot = isCash ? t('table3d.pool', { amount: money(pool, currency) }) : `${money(pool, currency)} ${t('tv.prizePool')}`;
    return { top: p.top, main: p.blinds, sub: p.next, foot: pool > 0 ? foot : '' };
  }, [t, session.blindLevels, levelIdx, timed, pool, currency, money, isCash]);
  useEffect(() => {
    if (ready && fit) scene.current?.setPrint(n ? print : { top: '', main: '', sub: '', foot: '' });
  }, [ready, fit, print, n, scene]);

  /* ---- the amount that leaves the case ---- */
  const [amount, setAmount] = useState<number | null>(null);
  const buyIn = amount ?? session.buyIn;
  const [pick, setPick] = useState(false);
  const [own, setOwn] = useState(false);
  /** the regulars who could still sit down */
  const [bench, setBench] = useState(false);
  useEffect(() => {
    if (!pick) setOwn(false);
  }, [pick]);
  const choose = (v: number) => {
    if (n === 0) onBuyInChange(v);
    else setAmount(Math.abs(v - session.buyIn) < 0.005 ? null : v);
    setPick(false);
    haptic(6);
  };
  const quick = [session.buyIn, 5, 10, 20, 50].filter((v, i, a) => v > 0 && a.indexOf(v) === i).sort((a, b) => a - b);

  /* ---- fingers ---- */
  const drag = useRef<Drag | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [carry, setCarry] = useState<{ from: string; seat: boolean } | null>(null);
  const [ask, setAsk] = useState<Ask | null>(null);
  const [used, setUsed] = useState(() => {
    try {
      return localStorage.getItem('chipstack.tableHint') === '1';
    } catch {
      return true;
    }
  });
  const learned = () => {
    if (used) return;
    setUsed(true);
    try {
      localStorage.setItem('chipstack.tableHint', '1');
    } catch {
      /* private mode: the hint comes again */
    }
  };

  useEffect(() => scene.current?.highlight(over ?? (ask?.kind === 'pot' ? ask.to : null) ?? selected), [over, ask, selected, ready, scene]);

  /** the chips a buy-in is handed over in, at the blinds being played */
  const dealt = (): ChipCount[] => {
    try {
      const h = handoutStack(denominations, session, unit, buyIn, levelIdx);
      return h.denomsUsed.map((x) => ({ value: x.value, n: h.counts[x.id] || 0 }));
    } catch {
      return chipsFor(moneyToUnits(buyIn, unit), base, kinds.map((k) => k.value));
    }
  };
  const byId = (id: string) => ledger.find((p) => p.id === id);
  const here = (e: { clientX: number; clientY: number }) => {
    const r = box.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  /** whose place is this? */
  const placeAt = (x: number, y: number, from: string, seat: boolean): string | null => {
    if (!fit) return null;
    let best: string | null = null;
    let near = 78;
    for (const [id, s] of seats) {
      if (id === from) continue;
      const p = byId(id);
      if (!p || (hasLeft(p) && from !== BANK && !seat)) continue;
      const c = chipPx.get(id) ?? { x: s.sx, y: s.sy };
      const d = Math.min(Math.hypot(x - s.sx, y - s.sy), Math.hypot(x - c.x, y - c.y));
      if (d < near) {
        near = d;
        best = id;
      }
    }
    if (!best && !seat && from !== BANK && y > fit.h - 86) return BANK;
    return best;
  };

  /* ---- and the television is told, while the chips are still in the air ---- */
  const post = useHandPost();
  const hand = useRef<TableHand | null>(null);
  const places = useMemo(() => new Map(players.map((p) => [p.id, p.at])), [players]);
  const tell = useCallback((news: Partial<TableHand>) => {
    if (!hand.current) return;
    hand.current = { ...hand.current, ...news };
    post.current?.put(hand.current);
    if (hand.current.is === 'done' || hand.current.is === 'back') hand.current = null;
  }, [post]);
  /** the finger's pixel, as a place among the players */
  const among = (x: number, y: number) => {
    if (!fit) return { x: 0, y: 0 };
    const p = unproject(fit, x, y - LIFT_PX, HAND_Y);
    return toRound(fit, places, caseAt, p);
  };

  const cancelAsk = useCallback(() => {
    setAsk(null);
    scene.current?.drop(null);
    tell({ is: 'back', over: null });
  }, [scene, tell]);
  useBackHandler(!!ask || pick || bench, () => {
    if (ask) cancelAsk();
    else if (pick) setPick(false);
    else setBench(false);
  });

  const down = (from: string) => (e: ReactPointerEvent<HTMLElement>) => {
    if (e.button !== 0 || drag.current) return;
    if (ask) cancelAsk();
    const { x, y } = here(e);
    const el = e.currentTarget;
    const d: Drag = { from, x, y, id: e.pointerId, live: false, seat: false, over: null, hold: null };
    drag.current = d;
    try {
      el.setPointerCapture(e.pointerId);
    } catch {
      /* a synthetic pointer cannot be captured */
    }
    const s = seats.get(from);
    // resting on the face, not on the chips, picks the player up
    if (s && n > 1 && Math.hypot(x - s.sx, y - s.sy) < TOKEN_R * fit!.px * 1.25) {
      d.hold = window.setTimeout(() => {
        if (drag.current !== d || d.live) return;
        d.live = true;
        d.seat = true;
        haptic([10, 30, 10]);
        setCarry({ from, seat: true });
      }, HOLD_MS);
    }
  };
  const move = (e: ReactPointerEvent<HTMLElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    const { x, y } = here(e);
    if (!d.live) {
      if (Math.hypot(x - d.x, y - d.y) < DRAG_PX) return;
      if (d.hold) window.clearTimeout(d.hold);
      const p = byId(d.from);
      if (d.from !== BANK && (!p || hasLeft(p) || !(p.chips || 0))) return;
      d.live = true;
      const chips = handful(d.from === BANK ? dealt() : players.find((x) => x.id === d.from)?.piles ?? []);
      scene.current?.grab(d.from, chips);
      hand.current = { g: Date.now(), is: 'up', from: d.from, over: null, chips, x: 0, y: 0, amount: d.from === BANK ? buyIn : null };
      onSelect(null);
      setPick(false);
      setBench(false);
      haptic(9);
    }
    if (!d.seat) scene.current?.drag(x, y - LIFT_PX);
    const o = placeAt(x, y - (d.seat ? 0 : LIFT_PX * 0.55), d.from, d.seat);
    if (o !== d.over) {
      d.over = o;
      setOver(o);
      if (o) haptic(6);
    }
    if (!d.seat) tell({ ...among(x, y), over: o });
    setCarry((c) => (c && c.from === d.from && c.seat === d.seat ? c : { from: d.from, seat: d.seat }));
  };
  const end = (e: ReactPointerEvent<HTMLElement>, cancelled: boolean) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    drag.current = null;
    if (d.hold) window.clearTimeout(d.hold);
    setOver(null);
    setCarry(null);
    if (!d.live) {
      if (cancelled) return;
      if (d.from === BANK) setPick((v) => !v);
      else onSelect(selected === d.from ? null : d.from);
      return;
    }
    if (d.seat) {
      if (d.over && !cancelled) onSwap(d.from, d.over);
      return;
    }
    const to = cancelled ? null : d.over;
    if (!to) {
      scene.current?.drop(null);
      tell({ is: 'back', over: null });
      return;
    }
    learned();
    if (d.from === BANK) {
      tell({ is: 'done', over: to });
      onBuyIn(to, buyIn);
      return;
    }
    scene.current?.drop(to);
    tell({ is: 'ask', over: to, amount: to === BANK ? Math.round((byId(d.from)?.chips || 0) * unit * 100) / 100 : null });
    setAsk(to === BANK ? { kind: 'leave', from: d.from } : { kind: 'pot', from: d.from, to });
  };
  const grip = (from: string) => ({
    onPointerDown: down(from),
    onPointerMove: move,
    onPointerUp: (e: ReactPointerEvent<HTMLElement>) => end(e, false),
    onPointerCancel: (e: ReactPointerEvent<HTMLElement>) => end(e, true),
    onContextMenu: (e: { preventDefault: () => void }) => e.preventDefault(),
  });

  const pops = usePops(ledger, unit);

  /* ---- letters ---- */
  const casePx = fit ? project(fit, { x: caseAt.x, y: CASE_Y, z: fit.b + RAIL_W + CASE_GAP + CASE_D / 2 }) : null;
  const caseEdge = fit ? project(fit, { x: caseAt.x + caseAt.half, y: CASE_Y, z: fit.b + RAIL_W + CASE_GAP + CASE_D / 2 }) : null;
  const printAt = fit ? project(fit, { x: 0, y: 0, z: printZ(fit) }) : null;
  const railAt = fit ? project(fit, { x: 0, y: RAIL_H, z: fit.b + RAIL_W * 0.5 }) : null;

  const asked = ask && byId(ask.from);
  const target = ask?.kind === 'pot' ? byId(ask.to) : null;

  return (
    <div className="lt" ref={box} data-ready={ready ? '' : undefined} data-drag={carry ? '' : undefined} style={{ ['--lt-s' as string]: s0 } as CSSProperties}>
      {/* where the table will be in a moment: the first time it has to be fetched and built */}
      {fit && !ready && (() => {
        const l = project(fit, { x: -fit.a - RAIL_W, y: 0, z: 0 }).x;
        const u = project(fit, { x: 0, y: RAIL_H, z: -fit.b - RAIL_W }).y;
        const d = project(fit, { x: 0, y: 0, z: fit.b + RAIL_W }).y;
        return <div className="lt-wait" style={{ left: l, width: fit.w - 2 * l, top: u, height: d - u }} aria-hidden />;
      })()}
      {/* one canvas per look: the old one gives its graphics context back */}
      <canvas key={lookId} className="lt-gl" ref={canvas} aria-hidden />

      {/* nobody there yet: the night starts on the cloth */}
      {fit && n === 0 && (
        <div className="lt-empty" data-wide={fit.w > fit.h * 1.15 ? '' : undefined} style={{ top: project(fit, { x: 0, y: 0, z: -fit.b * 0.06 }).y }}>
          <h3>{t('table3d.who')}</h3>
          {state.lastLineup.length > 0 && (
            <button type="button" className="lt-again" onClick={() => { onSeatLineup(); haptic(14); }}>
              <b>{t('roster.lastLineup')}</b>
              <span>{state.lastLineup.slice(0, 9).map((l, i) => <i key={i}>{l.emoji || l.name.slice(0, 1)}</i>)}</span>
            </button>
          )}
          <Bench people={state.people} seated={ledger} max={8} onSeat={(id) => onSeat(id, buyIn)} onPeople={onPeople} />
        </div>
      )}

      {fit &&
        ledger.map((p) => {
          const s = seats.get(p.id);
          if (!s) return null;
          const r = TOKEN_R * fit.px;
          const at = plateOf(fit, s, s0);
          const gone = hasLeft(p);
          const c = chipPx.get(p.id) ?? { x: s.sx, y: s.sy };
          const wide = 38 * s0;
          const g =
            s.side === 'top'
              ? { left: Math.min(s.sx - r, c.x - wide), top: s.sy - r, width: Math.max(s.sx + r, c.x + wide) - Math.min(s.sx - r, c.x - wide), height: c.y - s.sy + r + 24 * s0 }
              : { left: Math.min(s.sx - r, c.x - wide), top: s.sy - r - 16, width: Math.max(s.sx + r, c.x + wide) - Math.min(s.sx - r, c.x - wide), height: 2 * r + 18 };
          return (
            <div key={p.id} className={`lt-seat${gone ? ' is-out' : ''}${selected === p.id ? ' is-on' : ''}${over === p.id ? ' is-over' : ''}${leader === p.id ? ' is-leader' : ''}`}>
              <div className="lt-grip" data-grip={p.id} style={g} {...grip(p.id)} aria-hidden />
              <button
                type="button"
                className="lt-plate"
                data-side={s.side}
                style={at}
                onClick={() => onSelect(selected === p.id ? null : p.id)}
                aria-pressed={selected === p.id}
              >
                <PlateText p={p} unit={unit} currency={currency} pops={pops} k="lt" />
              </button>
            </div>
          );
        })}

      {/* blinds by hand: where they are printed */}
      {fit && n > 0 && onLevel && printAt && session.blindLevels.length > 1 && (
        <div className="lt-blinds" style={{ top: printAt.y + fit.px * 4.8 }}>
          {levelIdx > 0 && (
            <button type="button" className="lt-round" onClick={() => onLevel(-1)} aria-label={t('tv.lowerBlinds')}>
              <span style={{ transform: 'rotate(180deg)', display: 'inline-flex' }}><IconChevron size={18} /></span>
            </button>
          )}
          <button type="button" className="lt-up" onClick={() => { onLevel(1); haptic(14); }} disabled={!next}>{t('table3d.raise')}</button>
        </div>
      )}

      {/* the case */}
      {fit && casePx && caseEdge && (
        <>
          {n > 0 && <div
            className="lt-grip lt-case"
            data-grip={BANK}
            style={{ left: 0, top: casePx.y - 34, width: caseEdge.x + 6, height: 64 }}
            {...grip(BANK)}
            aria-hidden
          />}
          <button type="button" className={`lt-bank${pick ? ' is-on' : ''}`} style={{ left: caseEdge.x + 12, top: casePx.y - 24 }} onClick={() => { setPick((v) => !v); setBench(false); onSelect(null); }} aria-expanded={pick} aria-label={t('table3d.bankAria', { amount: money(buyIn, currency) })}>
            <b>{n ? `+${money(buyIn, currency)}` : t('table3d.buyInOf', { amount: money(buyIn, currency) })}</b>
            <IconChevron size={15} />
          </button>
          {n > 0 && (
            <button type="button" className={`lt-add${bench ? ' is-on' : ''}`} style={{ right: 6, top: casePx.y - 24 }} onClick={() => { if (state.people.some((p) => !ledger.some((l) => l.personId === p.id)) && n < TABLE_MAX) { setBench((v) => !v); setPick(false); onSelect(null); } else onPeople(); }} aria-expanded={bench} aria-label={t('roster.addPlayer')}>
              <IconPlus size={20} />
            </button>
          )}
        </>
      )}
      {fit && note && !ask && !pick && !bench && !dock && casePx && (
        <div className="lt-note" role="status" style={{ bottom: fit.h - casePx.y + 32 }}>{note}</div>
      )}
      {fit && n > 1 && !used && !carry && !ask && !note && !selected && casePx && (
        <div className="lt-hint" style={{ top: railAt!.y }} aria-hidden>{t('table3d.hint')}</div>
      )}

      {/* what is in the hand, in words, in the middle of the table: no finger is there */}
      {carry && fit && printAt && (
        <div className={`lt-carry${over ? ' is-over' : ''}`} style={{ top: printAt.y - fit.px * 0.6 }} aria-hidden>
          {carry.seat
            ? over
              ? t('table3d.swap', { a: byId(carry.from)?.name ?? '', b: byId(over)?.name ?? '' })
              : byId(carry.from)?.name
            : carryText(t, (id) => byId(id)?.name ?? '', { from: carry.from, over, amount: money(buyIn, currency) })}
        </div>
      )}

      {/* how much comes out of the case */}
      {pick && (
        <div className="lt-panel" role="group" aria-label={t('plan.buyIn')}>
          <div className="lt-panel-h">
            <span>{n ? t('table3d.bank') : t('table3d.buyInTonight')}</span>
            <button type="button" className="lt-x" onClick={() => setPick(false)} aria-label={t('common.cancel')}>×</button>
          </div>
          <div className="lt-pills">
            {quick.map((v) => (
              <button key={v} type="button" className={`lt-pill${Math.abs(v - buyIn) < 0.005 && !own ? ' is-on' : ''}`} onClick={() => choose(v)}>
                {money(v, currency)}
              </button>
            ))}
            <button type="button" className={`lt-pill${own ? ' is-on' : ''}`} onClick={() => setOwn(true)}>✎</button>
          </div>
          {own && (
            <div className="input-affix lt-own">
              <span className="affix">{currency}</span>
              <MoneyInput value={buyIn} autoFocus ariaLabel={t('table3d.other')} onCommit={(v) => v > 0 && (n === 0 ? onBuyInChange(v) : setAmount(v))} />
              <button type="button" className="btn btn-primary btn-sm" style={{ margin: 4 }} onClick={() => setPick(false)}>{t('common.ok')}</button>
            </div>
          )}
        </div>
      )}

      {bench && n > 0 && (
        <div className="lt-panel" role="group" aria-label={t('roster.addPlayer')}>
          <div className="lt-panel-h">
            <span>{t('table3d.joins', { amount: money(buyIn, currency) })}</span>
            <button type="button" className="lt-x" onClick={() => setBench(false)} aria-label={t('common.cancel')}>×</button>
          </div>
          <Bench people={state.people} seated={ledger} max={12} onSeat={(id) => onSeat(id, buyIn)} onPeople={() => { setBench(false); onPeople(); }} />
        </div>
      )}

      {ask?.kind === 'pot' && asked && target && (
        <PotPanel
          key={`${ask.from}>${ask.to}`}
          from={{ name: asked.name || 'Player', emoji: asked.emoji }}
          to={{ name: target.name || 'Player', emoji: target.emoji }}
          units={asked.chips || 0}
          step={kinds[0]?.value ?? 1}
          unit={unit}
          currency={currency}
          onCancel={cancelAsk}
          onPart={(units) => tell({ amount: Math.round(units * unit * 100) / 100 })}
          onDone={(units) => {
            setAsk(null);
            tell({ is: 'done', amount: Math.round(units * unit * 100) / 100 });
            onPot(ask.from, ask.to, units);
          }}
        />
      )}
      {ask?.kind === 'leave' && asked && (
        <div className="lt-panel" role="group">
          <div className="lt-panel-h">{t('table3d.leaveAsk', { name: asked.name || 'Player' })}</div>
          <div className="lt-pills">
            <button type="button" className="lt-pill is-main" onClick={() => { setAsk(null); tell({ is: 'done' }); onCashOut(ask.from, Math.round((asked.chips || 0) * unit * 100) / 100); }}>
              {t('table3d.leaveYes', { amount: money((asked.chips || 0) * unit, currency) })}
            </button>
            <button type="button" className="lt-pill" onClick={cancelAsk}>{t('common.cancel')}</button>
          </div>
        </div>
      )}
      {!ask && !pick && !bench && dock && <div className="lt-dock">{dock}</div>}
    </div>
  );
}

/** The regulars, as faces: one tap and they sit down. Whoever sits already is not on it. */
function Bench({ people, seated, max, onSeat, onPeople }: { people: Person[]; seated: LedgerPlayer[]; max: number; onSeat: (id: string) => void; onPeople: () => void }) {
  const t = useT();
  const here = new Set(seated.map((p) => p.personId));
  const free = people
    .filter((p) => !here.has(p.id))
    .sort((a, b) => (b.lastPlayedAt ?? 0) - (a.lastPlayedAt ?? 0) || a.name.localeCompare(b.name))
    .slice(0, max);
  return (
    <div className="lt-bench">
      {free.map((p) => (
        <button key={p.id} type="button" onClick={() => { onSeat(p.id); haptic(10); }}>
          <i aria-hidden>{p.emoji || '🙂'}</i>
          <span>{p.name}</span>
        </button>
      ))}
      <button type="button" className="is-new" onClick={onPeople}>
        <i aria-hidden><IconPlus size={22} /></i>
        <span>{t('table3d.new')}</span>
      </button>
    </div>
  );
}

/** As many as a hand holds, in the mix they lie there: big ones at the bottom. */
function handful(chips: ChipCount[], max = 12): number[] {
  const all = [...chips].sort((a, b) => b.value - a.value).flatMap((c) => Array<number>(c.n).fill(c.value));
  if (all.length <= max) return all;
  return Array.from({ length: max }, (_, i) => all[Math.floor(((i + 0.5) / max) * all.length)]);
}

/** How much of it? Everything is the first answer, because most pots worth telling the phone
 *  about are somebody's last chips. */
function PotPanel({
  from,
  to,
  units,
  step,
  unit,
  currency,
  onPart,
  onDone,
  onCancel,
}: {
  from: { name: string; emoji?: string };
  to: { name: string; emoji?: string };
  units: number;
  step: number;
  unit: number;
  currency: string;
  /** the slider says how much, nobody has pressed yet */
  onPart: (units: number) => void;
  onDone: (units: number) => void;
  onCancel: () => void;
}) {
  const t = useT();
  const { money } = useFmt();
  const [part, setPart] = useState<number | null>(null);
  const say = (u: number) => money(Math.round(u * unit * 100) / 100, currency);
  const quick = [0.5, 1, 2, 5, 10, 20, 50].map((m) => Math.round(m / unit)).filter((u) => u >= step && u < units * 0.95).slice(-3);
  const snap = (v: number) => Math.min(units, Math.max(step, Math.round(v / step) * step));
  return (
    <div className="lt-panel" role="group" aria-label={`${from.name} → ${to.name}`}>
      <div className="lt-panel-h">
        <span>{from.emoji} {from.name}</span>
        <i aria-hidden>→</i>
        <span>{to.emoji} {to.name}</span>
        <button type="button" className="lt-x" onClick={onCancel} aria-label={t('common.cancel')}>×</button>
      </div>
      <div className="lt-pills is-row" style={{ ['--n' as string]: quick.length } as CSSProperties}>
        <button type="button" className="lt-pill is-main" onClick={() => onDone(units)}>{t('table3d.all', { amount: say(units) })}</button>
        {quick.map((u) => (
          <button key={u} type="button" className="lt-pill" onClick={() => onDone(u)}>{say(u)}</button>
        ))}
      </div>
      <div className="lt-slide">
        <input
          type="range"
          className="range"
          min={0}
          max={units}
          step="any"
          value={part ?? units / 2}
          style={{ ['--pct' as string]: `${((part ?? units / 2) / units) * 100}%` }}
          onChange={(e) => {
            const v = snap(+e.target.value);
            if (v === part) return;
            haptic(3);
            setPart(v);
            onPart(v);
          }}
          aria-label={t('table3d.other')}
          aria-valuetext={say(part ?? snap(units / 2))}
        />
        <button type="button" className={`lt-pill${part !== null ? ' is-main' : ''}`} onClick={() => onDone(part ?? snap(units / 2))}>
          {say(part ?? snap(units / 2))}
        </button>
      </div>
    </div>
  );
}

/** how long after the last touch the table still follows the hand */
const TILT_MS = 9000;

/** The phone is tilted a little, and one looks a little round the piles.
 *
 *  Only for a moment after a touch, and only while the table is on the screen: a hand is never
 *  still, so following it all evening would mean drawing all evening. */
function useTilt(box: { current: HTMLElement | null }, scene: { current: TableScene | null }, on: boolean) {
  useEffect(() => {
    const el = box.current;
    if (!on || !el || typeof DeviceOrientationEvent === 'undefined') return;
    let rest: { b: number; g: number } | null = null;
    let seen = false;
    let nap: number | null = null;
    const turn = (e: DeviceOrientationEvent) => {
      if (e.beta === null || e.gamma === null) return;
      // however it is held right now is straight ahead, and it creeps along with the hand
      if (!rest) rest = { b: e.beta, g: e.gamma };
      rest.b += (e.beta - rest.b) * 0.02;
      rest.g += (e.gamma - rest.g) * 0.02;
      const clamp = (v: number) => Math.max(-1, Math.min(1, v / 14));
      scene.current?.lean(clamp(e.gamma - rest.g), clamp(e.beta - rest.b));
    };
    const sleep = () => {
      window.removeEventListener('deviceorientation', turn);
      if (nap) window.clearTimeout(nap);
      nap = null;
      rest = null;
    };
    const wake = () => {
      if (!seen || document.hidden) return;
      if (nap) window.clearTimeout(nap);
      else window.addEventListener('deviceorientation', turn);
      nap = window.setTimeout(() => {
        sleep();
        scene.current?.lean(0, 0);
      }, TILT_MS);
    };
    const io = new IntersectionObserver(([x]) => {
      seen = x.isIntersecting;
      if (seen) wake();
      else sleep();
    });
    io.observe(el);
    window.addEventListener('pointerdown', wake, { passive: true });
    return () => {
      sleep();
      io.disconnect();
      window.removeEventListener('pointerdown', wake);
    };
  }, [on, box, scene]);
}

export default memo(LiveTable);
