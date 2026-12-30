import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { useStore } from '../store';
import { useFmt, useT } from '../lib/i18n';
import { moneyToUnits } from '../lib/distribution';
import { handoutStack, startingStackOf } from '../lib/startingStack';
import { chipsFor, pilesOf, pileSpots, type ChipCount } from '../lib/chipPiles';
import { BANK, flowsBetween } from '../lib/chipFlows';
import { chipsRound, layTable, plateOf, project, CASE_D, CASE_GAP, CASE_Y, printZ, RAIL_H, RAIL_W, TABLE_MAX, TOKEN_R, type Seat } from '../lib/tableFit';
import { netOf } from '../lib/settle';
import { usePops } from '../lib/usePops';
import { haptic } from '../lib/platform';
import { useBackHandler } from '../lib/backHandler';
import { LOOKS, lookOf } from '../table3d/looks';
import type { ChipKind, TablePlayer, TableScene } from '../table3d/scene';
import { IconChevron, IconPlus } from './Icons';
import MoneyInput from './MoneyInput';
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

  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const scene = useRef<TableScene | null>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [ready, setReady] = useState(false);

  /* ---- the window ---- */
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    // a tab that is not on top has no size: the table stays as it was
    const read = () => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      if (w > 40 && h > 40) setSize((s) => (s.w === w && s.h === h ? s : { w, h }));
    };
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  /* ---- the picture ---- */
  const light = useLight();
  const lookId = lookOf(settings.skin, light);
  const calm = settings.chipAnim === 'off' || (typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const lands = useRef(0);
  const onFailRef = useRef(onFail);
  onFailRef.current = onFail;
  useEffect(() => {
    let alive = true;
    let made: TableScene | null = null;
    const el = canvas.current;
    if (!el) return;
    setReady(false);
    const lost = (e: Event) => {
      e.preventDefault();
      onFailRef.current();
    };
    el.addEventListener('webglcontextlost', lost);
    (async () => {
      const [{ TableScene: Scene }] = await Promise.all([
        import('../table3d/scene'),
        // the numbers on the cloth are drawn once: with the right font or not at all
        document.fonts?.load(LOOKS[lookId].font.replace('{s}', '40')).catch(() => []),
      ]);
      if (!alive) return;
      made = await Scene.open(el, LOOKS[lookId], {
        // every chip that touches down is felt, as long as there are not too many at once
        onLand: () => {
          const now = performance.now();
          if (now - lands.current < 45) return;
          lands.current = now;
          haptic(4);
        },
        onError: () => onFailRef.current(),
      });
      if (!alive) {
        made.dispose();
        return;
      }
      scene.current = made;
      if (import.meta.env.DEV) (globalThis as unknown as { __table?: TableScene }).__table = made;
      setReady(true);
    })().catch(() => {
      if (alive) onFailRef.current();
    });
    return () => {
      alive = false;
      el.removeEventListener('webglcontextlost', lost);
      scene.current = null;
      made?.dispose();
    };
  }, [lookId]);
  useEffect(() => scene.current?.setCalm(calm), [calm, ready]);
  useTilt(scene, ready && !calm);

  /* ---- who sits where ---- */
  const n = ledger.length;
  const ids = ledger.map((p) => p.id).join('|');
  const laid = useMemo(() => (size.w ? layTable(size.w, size.h, n) : null), [size, n]);
  const fit = laid?.fit ?? null;
  const s0 = laid?.s ?? 1;
  const seats = useMemo(() => {
    const m = new Map<string, Seat>();
    laid?.seats.forEach((s, i) => ledger[i] && m.set(ledger[i].id, s));
    return m;
  }, [laid, ids]); // eslint-disable-line react-hooks/exhaustive-deps
  /** the case stands bottom left, from this pixel to that one */
  const caseAt = useMemo(() => {
    if (!fit) return { x: 0, half: 0 };
    const z = fit.b + RAIL_W + CASE_GAP + CASE_D / 2;
    const { depth } = project(fit, { x: 0, y: CASE_Y, z });
    const scale = (fit.px * fit.dist) / depth;
    const from = 14;
    const to = Math.min(fit.w - 178, 330);
    return { x: ((from + to) / 2 - fit.w / 2) / scale, half: (to - from) / 2 / scale };
  }, [fit]);

  /* ---- what lies in front of them ---- */
  const base = useMemo<ChipCount[]>(() => {
    try {
      const s = startingStackOf(denominations, session, unit);
      return s.denomsUsed.map((d) => ({ value: d.value, n: s.counts[d.id] || 0 })).filter((c) => c.n > 0);
    } catch {
      return [];
    }
  }, [denominations, session, unit]);
  const kinds = useMemo<ChipKind[]>(() => {
    const least = base[0]?.value ?? 0;
    const seen = new Set<number>();
    return denominations
      .filter((d) => d.enabled && d.value >= least && d.value > 0 && !seen.has(d.value) && seen.add(d.value))
      .sort((a, b) => a.value - b.value)
      .map((d) => ({ value: d.value, color: d.color, accent: d.accent }));
  }, [denominations, base]);
  /** the case shows what is dealt from, not every colour somebody owns */
  const caseKinds = useMemo(() => {
    const used = new Set(base.map((b) => b.value));
    const inUse = kinds.filter((k) => used.has(k.value));
    return inUse.length ? [...inUse, ...kinds.filter((k) => !used.has(k.value))] : kinds;
  }, [kinds, base]);

  const top = ledger.reduce((m, p) => (p.out ? m : Math.max(m, p.chips || 0)), 0);
  const alone = ledger.filter((p) => !p.out && (p.chips || 0) === top).length === 1 && ledger.length > 1 && top > 0;
  const players = useMemo<TablePlayer[]>(
    () => {
      const piles = ledger.map((p) => (p.out ? [] : pilesOf(chipsFor(p.chips || 0, base, kinds.map((k) => k.value), n > 8 ? 24 : undefined), undefined, n <= 6 ? 6 : 4)));
      const round = ledger.map((p) => seats.get(p.id)).filter((s): s is Seat => !!s);
      // somebody with nothing left still has a place where chips would go
      const at = fit && round.length === n ? chipsRound(fit, round, piles.map((x) => pileSpots(Math.max(1, x.length)))) : [];
      return ledger.map((p, i) => ({
        id: p.id,
        emoji: p.emoji || '🙂',
        out: !!p.out,
        leader: alone && !p.out && (p.chips || 0) === top,
        piles: piles[i],
        at: at[i] ?? { x: 0, z: 0 },
      }));
    },
    [ledger, base, kinds, alone, top, n, fit, seats],
  );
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
  }, [ready, fit, seats, caseAt, players, caseKinds, ledger, unit, calm]);

  const level = session.blindLevels[Math.min(levelIdx, session.blindLevels.length - 1)];
  const next = session.blindLevels[levelIdx + 1];
  const pool = ledger.reduce((s, p) => s + (p.buyIn || 0) - (isCash ? p.cashOut || 0 : 0), 0);
  const print = useMemo(
    () => ({
      top: t('tv.level', { n: levelIdx + 1 }),
      main: level ? `${level.smallBlind} / ${level.bigBlind}` : '',
      sub: next ? t('tv.next', { blinds: `${next.smallBlind} / ${next.bigBlind}` }) : t('tv.topLevel'),
      foot: n && pool > 0 ? t('table3d.pool', { amount: money(Math.max(0, pool), currency) }) : '',
    }),
    [t, level, next, levelIdx, n, pool, currency, money],
  );
  useEffect(() => {
    if (ready && fit) scene.current?.setPrint(n ? print : { top: '', main: '', sub: '', foot: '' });
  }, [ready, fit, print, n]);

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

  useEffect(() => scene.current?.highlight(over ?? (ask?.kind === 'pot' ? ask.to : null) ?? selected), [over, ask, selected, ready]);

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
      if (!p || (p.out && from !== BANK && !seat)) continue;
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

  const cancelAsk = useCallback(() => {
    setAsk(null);
    scene.current?.drop(null);
  }, []);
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
      if (d.from !== BANK && (!p || p.out || !(p.chips || 0))) return;
      d.live = true;
      scene.current?.grab(d.from, d.from === BANK ? handful(dealt()) : handful(chipsFor(p!.chips || 0, base, kinds.map((k) => k.value))), x, y - LIFT_PX);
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
      return;
    }
    learned();
    if (d.from === BANK) {
      onBuyIn(to, buyIn);
      return;
    }
    scene.current?.drop(to);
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
          const net = netOf(p, unit);
          const holds = money((p.chips || 0) * unit, currency);
          const gone = !!p.out;
          const c = chipPx.get(p.id) ?? { x: s.sx, y: s.sy };
          const wide = 38 * s0;
          const g =
            s.side === 'top'
              ? { left: Math.min(s.sx - r, c.x - wide), top: s.sy - r, width: Math.max(s.sx + r, c.x + wide) - Math.min(s.sx - r, c.x - wide), height: c.y - s.sy + r + 24 * s0 }
              : { left: Math.min(s.sx - r, c.x - wide), top: s.sy - r - 16, width: Math.max(s.sx + r, c.x + wide) - Math.min(s.sx - r, c.x - wide), height: 2 * r + 18 };
          return (
            <div key={p.id} className={`lt-seat${gone ? ' is-out' : ''}${selected === p.id ? ' is-on' : ''}${over === p.id ? ' is-over' : ''}${alone && !gone && (p.chips || 0) === top ? ' is-leader' : ''}`}>
              <div className="lt-grip" data-grip={p.id} style={g} {...grip(p.id)} aria-hidden />
              <button
                type="button"
                className="lt-plate"
                data-side={s.side}
                style={at}
                onClick={() => onSelect(selected === p.id ? null : p.id)}
                aria-pressed={selected === p.id}
              >
                <span className="lt-name">{p.name || t('roster.name')}</span>
                {gone ? (
                  <span className="lt-amt is-gone">{(p.cashOut || 0) > 0 ? t('roster.out') : t('roster.busted')}</span>
                ) : (
                  <span className="lt-amt" style={holds.length > 8 ? { fontSize: `${8 / holds.length}em` } : undefined}><b>{(p.chips || 0) > 0 || p.chips === 0 ? holds : '—'}</b></span>
                )}
                {pops.filter((x) => x.id === p.id).map((x) => (
                  <span key={x.key} className={`lt-pop ${x.units > 0 ? 'pos' : 'neg'}`} aria-hidden>{x.units > 0 ? '+' : '−'}{money(Math.round(Math.abs(x.units) * unit * 100) / 100, currency)}</span>
                ))}
                <span className={`lt-net ${net > 0.004 ? 'pos' : net < -0.004 ? 'neg' : ''}`}>
                  {net > 0.004 ? '+' : net < -0.004 ? '−' : '±'}{money(Math.abs(net), currency)}
                </span>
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
            : carry.from === BANK
              ? over
                ? t('table3d.toPlayer', { amount: money(buyIn, currency), name: byId(over)?.name ?? '' })
                : `+${money(buyIn, currency)}`
              : over === BANK
                ? t('table3d.leaves', { name: byId(carry.from)?.name ?? '' })
                : over
                  ? `${byId(carry.from)?.name} → ${byId(over)?.name}`
                  : byId(carry.from)?.name}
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
          onDone={(units) => {
            setAsk(null);
            onPot(ask.from, ask.to, units);
          }}
        />
      )}
      {ask?.kind === 'leave' && asked && (
        <div className="lt-panel" role="group">
          <div className="lt-panel-h">{t('table3d.leaveAsk', { name: asked.name || 'Player' })}</div>
          <div className="lt-pills">
            <button type="button" className="lt-pill is-main" onClick={() => { setAsk(null); onCashOut(ask.from, Math.round((asked.chips || 0) * unit * 100) / 100); }}>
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
  onDone,
  onCancel,
}: {
  from: { name: string; emoji?: string };
  to: { name: string; emoji?: string };
  units: number;
  step: number;
  unit: number;
  currency: string;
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
            if (v !== part) haptic(3);
            setPart(v);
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

/** Is the app in its light dress? The attribute App.tsx writes, and the system behind "auto". */
function useLight(): boolean {
  const read = () => {
    const th = document.documentElement.getAttribute('data-theme');
    return th === 'light' || (th === 'system' && window.matchMedia('(prefers-color-scheme: light)').matches);
  };
  const [light, setLight] = useState(read);
  useEffect(() => {
    const on = () => setLight(read());
    on();
    const mo = new MutationObserver(on);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    const mq = window.matchMedia('(prefers-color-scheme: light)');
    mq.addEventListener?.('change', on);
    return () => {
      mo.disconnect();
      mq.removeEventListener?.('change', on);
    };
  }, []);
  return light;
}

/** The phone is tilted a little, and one looks a little round the piles. */
function useTilt(scene: { current: TableScene | null }, on: boolean) {
  useEffect(() => {
    if (!on || typeof DeviceOrientationEvent === 'undefined') return;
    let rest: { b: number; g: number } | null = null;
    const turn = (e: DeviceOrientationEvent) => {
      if (e.beta === null || e.gamma === null) return;
      // however it is held right now is straight ahead, and it creeps along with the hand
      if (!rest) rest = { b: e.beta, g: e.gamma };
      rest.b += (e.beta - rest.b) * 0.02;
      rest.g += (e.gamma - rest.g) * 0.02;
      const clamp = (v: number) => Math.max(-1, Math.min(1, v / 14));
      scene.current?.lean(clamp(e.gamma - rest.g), clamp(e.beta - rest.b));
    };
    window.addEventListener('deviceorientation', turn);
    return () => window.removeEventListener('deviceorientation', turn);
  }, [on, scene]);
}

export default memo(LiveTable);
