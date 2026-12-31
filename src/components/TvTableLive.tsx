import { memo, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import type { Denomination, LedgerPlayer, SessionConfig } from '../types';
import { useFmt, useT } from '../lib/i18n';
import { carryText } from '../lib/carryText';
import { BANK, flowsBetween } from '../lib/chipFlows';
import { plateOf, project, CASE_D, CASE_GAP, CASE_Y, RAIL_W } from '../lib/tableFit';
import { ASK_LOST_MS, fromRound, HandWatch, LOST_MS, OWED_MS, type TableHand } from '../lib/tableHand';
import { layWall } from '../lib/tableWall';
import { useRemoteHand } from '../lib/useHand';
import { usePops } from '../lib/usePops';
import { tvLookOf } from '../table3d/looks';
import type { TableScene, TimeLeft } from '../table3d/scene';
import { useRound } from '../table3d/useRound';
import { useTableScene } from '../table3d/useTableScene';
import PlateText from './PlateText';

/** What stands on the cloth, from top to bottom. */
export interface WallPrint {
  top: string;
  blinds: string;
  next: string;
  foot: string;
  /** somebody plays by a clock: then the time is the biggest thing on the table */
  clock?: TimeLeft & { time: string };
  /** in front of the table, beside the case */
  aside: string[];
  /** the phone is going round the table with its camera: whose stacks it has just counted */
  counting?: { step: string; name: string; amount: string };
}

/**
 * The phone's table on the wall: the same places, the same piles, the same case, the same
 * chips in the air (components/LiveTable, and lib/tableWall for how that is laid out).
 *
 * Two things arrive from the phone. The ledger, as always: what has changed between two of
 * them is worked out here (lib/chipFlows), and those chips travel. And the hand
 * (lib/tableHand): while somebody is still carrying chips over there, they hang over the same
 * place here, and whoever would get them lights up.
 *
 * `quality`: 'full' moves whatever it takes, 'still' never moves, 'auto' finds out what this
 * television can do (lib/tablePace). Between two changes none of them draws anything.
 */
function TvTableLive({
  ledger,
  denominations,
  session,
  currency,
  unitValue,
  skin,
  least,
  quality,
  code,
  scale,
  print,
  onFail,
}: {
  ledger: LedgerPlayer[];
  denominations: Denomination[];
  session: SessionConfig;
  currency: string;
  unitValue: number;
  skin: string;
  /** chips smaller than this have been raced off */
  least: number;
  quality: 'full' | 'auto' | 'still';
  /** the session whose phone is listened to; null where there is none */
  code: string | null;
  /** somebody wants the blinds, or the level, bigger or smaller than that */
  scale?: { blinds?: number; level?: number };
  print: WallPrint;
  onFail: () => void;
}) {
  const t = useT();
  const { money } = useFmt();
  const look = tvLookOf(skin);
  const { box, canvas, scene, size, ready } = useTableScene(look, { wall: true }, onFail);

  const n = ledger.length;
  const timed = !!print.clock;
  const wall = useMemo(() => {
    const { w, h } = size;
    if (!w) return null;
    // lying on its side there is width to spare, held upright (on a phone) there is not
    return layWall(w, h, n, { w: w * (w > h ? 0.35 : 0.42), h: Math.min(h * (timed ? 0.4 : 0.34), w * 0.35) });
  }, [size, n, timed]);
  const { fit, seats, caseAt, caseKinds, leader, players } = useRound(ledger, denominations, session, unitValue, wall, { k: wall?.k, least });
  const s0 = wall?.s ?? 1;

  /* ---- the hand on the phone ---- */
  const [hand, setHand] = useState<Pick<TableHand, 'from' | 'over' | 'amount'> | null>(null);
  const watch = useRef(new HandWatch());
  /** when it was last heard of, and how long the way there may take */
  const pace = useRef({ at: 0, ms: 240 });
  const patience = useRef<number | null>(null);
  const places = useMemo(() => new Map(players.map((p) => [p.id, p.at])), [players]);

  const over = useCallback((back: boolean) => {
    if (patience.current) window.clearTimeout(patience.current);
    patience.current = null;
    watch.current.end();
    if (back) scene.current?.drop(null);
    setHand(null);
  }, [scene]);
  useEffect(() => () => { if (patience.current) window.clearTimeout(patience.current); }, []);

  useRemoteHand(code, (h, old) => {
    const s = scene.current;
    const at = performance.now();
    const news = watch.current.hear(h, old, at);
    if (!news) return;
    if (news === 'end') return over(true);
    if (news === 'new' && quality !== 'still') s?.grab(h.from, h.chips);
    /* Messages come a few times a second. Each is walked to in about the time the next one
       takes, so the chips keep moving instead of jumping from one to the other. */
    const last = pace.current;
    const ms = news === 'same' ? Math.max(120, Math.min(480, last.ms * 0.5 + (at - last.at) * 0.6)) : 240;
    pace.current = { at, ms };
    if (h.is === 'up') {
      if (fit) s?.carry(fromRound(fit, places, caseAt, h), ms);
    } else s?.drop(h.over);
    setHand((x) => (x && x.from === h.from && x.over === h.over && x.amount === h.amount ? x : { from: h.from, over: h.over, amount: h.amount }));
    if (patience.current) window.clearTimeout(patience.current);
    patience.current = window.setTimeout(() => over(true), h.is === 'up' ? LOST_MS : h.is === 'ask' ? ASK_LOST_MS : OWED_MS);
  });

  /* ---- the picture ---- */
  const before = useRef<LedgerPlayer[] | null>(null);
  const shown = useRef<TableScene | null>(null);
  useEffect(() => {
    const s = scene.current;
    if (!s || !ready || !fit) return;
    const fresh = shown.current !== s;
    s.setCalm(quality === 'still');
    s.setChips(caseKinds);
    // a television's memory is not a phone's: a few million dots are enough for a table
    const dots = fit.w * fit.h;
    const dpr = Math.min((window.devicePixelRatio || 1) * size.k, Math.sqrt((quality === 'full' ? 5.2e6 : 3.2e6) / dots));
    s.setFit(fit, seats, caseAt, dpr, { least: Math.min(1, dpr * 0.6), mayStop: quality === 'auto' });
    const flows = fresh || !before.current ? [] : flowsBetween(before.current, ledger, unitValue);
    /* Is this what the hand was about? Then its chips are the ones that travel. Anything else
       that happens at the table meanwhile leaves the hand alone. */
    const mine = watch.current.ledger(flows, performance.now());
    s.setTable(players, flows, { intro: fresh, hold: !!watch.current.now });
    if (mine) over(false);
    before.current = ledger;
    shown.current = s;
  }, [ready, fit, seats, caseAt, players, caseKinds, ledger, unitValue, quality, size.k, scene, over]);

  useEffect(() => scene.current?.highlight(hand?.over ?? null), [hand, ready, scene]);
  const { share, tone } = print.clock ?? { share: null, tone: 'run' as const };
  useEffect(() => {
    if (ready) scene.current?.setTime(share === null ? null : { share, tone });
  }, [ready, share, tone, scene, fit]);

  const pops = usePops(ledger, unitValue);

  /* ---- everything with letters ---- */
  /* The lines on the cloth grow together until they fill the free middle of it. */
  const m = wall?.middle;
  const [big, lead] = [scale?.blinds ?? 1, scale?.level ?? 1];
  const lines = (timed ? 1.2 * lead + 4.05 + 2.15 * big + 1.4 : 1.2 * lead + 3.3 * big + 1.4) + (print.foot ? 1.5 : 0);
  const wide = Math.max(timed ? 10 : 0, print.blinds.length * 0.46 * (timed ? 2.1 : 3.5) * big, print.foot.length * 0.5);
  const u = m ? Math.min(m.height / lines, m.width / wide, size.h * 0.052) : 0;
  const strip = fit ? project(fit, { x: caseAt.x + caseAt.half, y: CASE_Y, z: fit.b + RAIL_W + CASE_GAP + CASE_D / 2 }) : null;
  const nameOf = (id: string) => ledger.find((p) => p.id === id)?.name ?? '';
  const counting = hand ? undefined : print.counting;

  return (
    <div className="tvl" ref={box} data-ready={ready ? '' : undefined} data-hand={hand || counting ? '' : undefined} style={{ ['--tvl-s' as string]: s0 } as CSSProperties}>
      <canvas key={look} className="tvl-gl" ref={canvas} aria-hidden />
      {fit && m && strip && (
        <>
          <div className="tvl-print" data-clock={print.clock?.tone} style={{ left: m.left, top: m.top, width: m.width, height: m.height, fontSize: Math.round(u * 10) / 10, ['--big' as string]: big, ['--lead' as string]: lead } as CSSProperties}>
            <div className="tvl-top">{print.top}</div>
            {print.clock && <div className="tvl-time">{print.clock.time}</div>}
            <div className="tvl-blinds">{print.blinds}</div>
            <div className="tvl-next">{print.next}</div>
            {print.foot && <div className="tvl-foot">{print.foot}</div>}
          </div>
          {ledger.map((p) => {
            const seat = seats.get(p.id);
            if (!seat) return null;
            const is = p.id === hand?.over ? ' is-over' : p.id === leader ? ' is-leader' : '';
            return (
              <div key={p.id} className={`tvl-plate${is}${players.find((x) => x.id === p.id)?.out ? ' is-out' : ''}`} style={plateOf(fit, seat, s0)}>
                <PlateText p={p} unit={unitValue} currency={currency} pops={pops} k="tvl" />
              </div>
            );
          })}
          {hand && (
            <div className={`tvl-carry${hand.over ? ' is-over' : ''}`} style={{ top: m.top + m.height / 2, fontSize: Math.round(size.h * 0.05) }}>
              {carryText(t, nameOf, { from: hand.from, over: hand.over, amount: hand.amount === null ? null : money(hand.amount, currency) })}
              {hand.from !== BANK && hand.over && hand.amount !== null && <b>{money(hand.amount, currency)}</b>}
            </div>
          )}
          {counting && (
            <div className="tvl-carry" style={{ top: m.top + m.height / 2, fontSize: Math.round(size.h * 0.045) }}>
              <small>{counting.step}</small>
              {counting.name}
              {counting.amount && <b>{counting.amount}</b>}
            </div>
          )}
          {/* beside the case, where the phone has its buttons */}
          <div className="tvl-aside" style={{ left: strip.x + 24, top: strip.y, fontSize: Math.round(Math.min(34, size.h * 0.034, size.w * 0.031)) }}>
            {/* upright there is no room for how long it has been and will be; the time of day comes last */}
            {print.aside.filter((_, i, all) => size.w > size.h || i < 3 || i === all.length - 1).map((x) => <span key={x}>{x}</span>)}
          </div>
        </>
      )}
    </div>
  );
}

/** The words are put together anew with every tick of the clock, mostly to the same words. */
export default memo(TvTableLive, (a, b) =>
  (Object.keys(b) as (keyof typeof b)[]).every((k) => (k === 'print' ? JSON.stringify(a.print) === JSON.stringify(b.print) : Object.is(a[k], b[k]))));
