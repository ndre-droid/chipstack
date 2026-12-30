import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import type { Denomination } from '../types';
import { useFmt, useT } from '../lib/i18n';
import { chipsFor, pilesOf, pileSpots, type ChipCount } from '../lib/chipPiles';
import { flowsBetween, type FlowRow } from '../lib/chipFlows';
import { fitTable, makeRoom, project, railPath, RAIL_H, RAIL_W, unproject, type Seat } from '../lib/tableFit';
import { bulge, seatAngles } from '../lib/tableSeats';
import { LOOKS, tvLookOf } from '../table3d/looks';
import type { ChipKind, TablePlayer, TableScene } from '../table3d/scene';
import type { TvSeat } from './TvTable';
import { usePops } from '../lib/usePops';

/**
 * The cash game's table on the wall, as the thing itself: the same 3D table the phone shows
 * (table3d/scene.ts), with the players' plates and everything written on it still in HTML,
 * where the big screen's own text sizes and looks apply.
 *
 * It lives when somebody moves chips on the phone: a rebuy comes over the near edge, a pot
 * crosses the table. What has happened is worked out from the two tables before and after
 * (lib/chipFlows), so nothing new has to be sent.
 *
 * `quality` 'still' is for a television's own browser: one picture per change and nothing
 * in between. Between two changes neither draws anything.
 */
function TvTableLive({
  seats,
  rows,
  leaderId,
  chips,
  base,
  currency,
  unitValue,
  skin,
  quality,
  onFail,
  children,
}: {
  seats: TvSeat[];
  /** the same people as the ledger has them: what the chips' way is worked out from */
  rows: FlowRow[];
  leaderId: string | null;
  /** every chip that may lie there */
  chips: Denomination[];
  /** what everybody was dealt */
  base: ChipCount[];
  currency: string;
  unitValue: number;
  skin: string;
  quality: 'full' | 'still';
  onFail: () => void;
  children: ReactNode;
}) {
  const t = useT();
  const { money } = useFmt();
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const scene = useRef<TableScene | null>(null);
  const [size, setSize] = useState({ w: 0, h: 0, k: 1 });
  const [ready, setReady] = useState(false);
  const failed = useRef(onFail);
  failed.current = onFail;

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const read = () => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      if (w < 40 || h < 40) return;
      // the whole screen is laid out small and zoomed up: draw for what is really lit
      const k = Math.round((el.getBoundingClientRect().width / w) * 20) / 20 || 1;
      setSize((s) => (s.w === w && s.h === h && s.k === k ? s : { w, h, k }));
    };
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const look = tvLookOf(skin);
  useEffect(() => {
    let alive = true;
    let made: TableScene | null = null;
    const el = canvas.current;
    if (!el) return;
    setReady(false);
    const lost = (e: Event) => {
      e.preventDefault();
      failed.current();
    };
    el.addEventListener('webglcontextlost', lost);
    import('../table3d/scene')
      .then(({ TableScene: Scene }) => Scene.open(el, LOOKS[look], { tokens: false, onError: () => failed.current() }))
      .then((s) => {
        if (!alive) {
          s.dispose();
          return;
        }
        made = s;
        scene.current = s;
        setReady(true);
      })
      .catch(() => {
        if (alive) failed.current();
      });
    return () => {
      alive = false;
      el.removeEventListener('webglcontextlost', lost);
      scene.current = null;
      made?.dispose();
    };
  }, [look]);

  const n = seats.length;
  const small = n > 8 ? 0.68 : n > 6 ? 0.82 : 1;
  const plateW = Math.min(430, size.w * 0.3, size.h * 0.47) * small;
  const plateH = plateW * 0.32;
  /* The table fills the panel, the plates stand on its rail where they have always stood
     (lib/tableSeats): three a side for six, nobody off the end where the blinds need room.
     Seen at an angle the far side is shorter, so a place is the point of the rail nearest
     to where the drawn table had it. */
  const laid = useMemo(() => {
    if (!size.w) return null;
    const fit = fitTable(size.w, size.h, { caseRoom: false, px: Math.max(9, plateW * 0.07), elev: 55, top: plateH * 0.25, bottom: plateH * 0.2, side: size.w * 0.012 });
    const ring = railPath(fit.a, fit.b, fit.r, RAIL_W * 0.5, 480).map((p) => ({ p, s: project(fit, { x: p.x, y: RAIL_H * 0.5, z: p.z }) }));
    const xs = ring.map((r) => r.s.x);
    const ys = ring.map((r) => r.s.y);
    const [l, r, u, d] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const places = seatAngles(n).map((deg): Seat => {
      const a = (deg * Math.PI) / 180;
      const x = (l + r) / 2 + (bulge(Math.cos(a)) * (r - l)) / 2;
      const y = (u + d) / 2 + (bulge(Math.sin(a)) * (d - u)) / 2;
      const best = ring.reduce((m, q) => (Math.hypot(q.s.x - x, q.s.y - y) < Math.hypot(m.s.x - x, m.s.y - y) ? q : m));
      return { ...best.p, sx: best.s.x, sy: best.s.y, side: best.p.nz < -0.5 ? 'top' : best.p.x < 0 ? 'left' : 'right' };
    });
    return { fit, seats: places };
  }, [size.w, size.h, n, plateW, plateH]);

  const kinds = useMemo<ChipKind[]>(() => {
    const least = base[0]?.value ?? 0;
    const seen = new Set<number>();
    return chips
      .filter((d) => d.enabled && d.value >= least && d.value > 0 && !seen.has(d.value) && seen.add(d.value))
      .sort((a, b) => a.value - b.value)
      .map((d) => ({ value: d.value, color: d.color, accent: d.accent }));
  }, [chips, base]);

  /** the plate's middle: on the rail, but whole */
  const plateAt = (s: Seat) => ({
    x: Math.max(plateW / 2 + 2, Math.min(size.w - plateW / 2 - 2, s.sx)),
    y: Math.max(plateH / 2 + 2, Math.min(size.h - plateH / 2 - 2, s.sy)),
  });

  const held = useMemo(() => new Map(rows.map((r) => [r.id, r])), [rows]);
  const players = useMemo<TablePlayer[]>(() => {
    if (!laid) return [];
    const { fit } = laid;
    const piles = seats.map((s) => {
      const r = held.get(s.id);
      return !r || r.out ? [] : pilesOf(chipsFor(r.chips || 0, base, kinds.map((k) => k.value)), undefined, n <= 6 ? 6 : 4);
    });
    const spots = piles.map((p) => pileSpots(Math.max(1, p.length)));
    /* The chips go in front of the player: inwards from the plate until they clear it, as it
       is SEEN, whatever the angle does to it. */
    const wish = laid.seats.map((s, i) => {
      const at = plateAt(s);
      const halfW = (Math.max(...spots[i].map((o) => Math.abs(o.x))) + 1) * fit.px;
      const halfH = (Math.max(...spots[i].map((o) => Math.abs(o.z))) + 1) * fit.px * 0.8;
      const deg = seatAngles(n)[i];
      const long = Math.abs(bulge(Math.sin((deg * Math.PI) / 180))) >= 0.35;
      const up = at.y < size.h / 2;
      const x = long ? at.x + (size.w / 2 - at.x) * 0.14 : at.x - Math.sign(at.x - size.w / 2) * (plateW / 2 + halfW + fit.px * 0.4);
      const y = long ? at.y + (up ? 1 : -1) * (plateH / 2 + halfH + fit.px * (up ? 1.1 : 0.35)) : at.y;
      return unproject(fit, x, y, 0);
    });
    const at = makeRoom(fit, spots, wish);
    return seats.map((s, i) => ({ id: s.id, emoji: s.emoji, out: s.out, leader: s.id === leaderId, piles: piles[i], at: at[i] }));
  }, [laid, seats, held, base, kinds, n, leaderId, plateW, plateH, size.w, size.h]); // eslint-disable-line react-hooks/exhaustive-deps

  const before = useRef<FlowRow[] | null>(null);
  const shown = useRef<TableScene | null>(null);
  useEffect(() => {
    const s = scene.current;
    if (!s || !ready || !laid) return;
    const fresh = shown.current !== s;
    s.setCalm(quality === 'still');
    s.setChips(kinds);
    // a television's memory is not a phone's: four million dots are enough for a table
    const dots = size.w * size.h;
    const dpr = Math.min((window.devicePixelRatio || 1) * size.k, Math.sqrt((quality === 'still' ? 2.6e6 : 5.2e6) / dots));
    s.setFit(laid.fit, new Map(seats.map((x, i) => [x.id, laid.seats[i]])), { x: 0, half: 0 }, dpr);
    s.setTable(players, fresh || !before.current ? [] : flowsBetween(before.current, rows, unitValue), { still: fresh });
    before.current = rows;
    shown.current = s;
  }, [ready, laid, players, kinds, rows, seats, unitValue, quality, size]);

  const pops = usePops(rows, unitValue);
  const longest = Math.max(1, ...seats.map((s) => (money(s.stackMoney ?? s.amount, currency) + (s.net ? ` +${money(Math.abs(s.net), currency)}` : '')).length));
  const plateFs = plateH * 0.3 * Math.min(1, 15 / longest);
  /* The print stands between the chips of whoever sits at the top and at the bottom of it. */
  const mid = useMemo(() => {
    if (!laid || players.length !== n) return null;
    const { fit } = laid;
    let from = size.h * 0.16;
    let to = size.h * 0.88;
    players.forEach((p) => {
      const c = project(fit, { ...p.at, y: 0 });
      if (Math.abs(c.x - size.w / 2) > size.w * 0.17) return;
      const half = (Math.max(...pileSpots(Math.max(1, p.piles.length)).map((o) => Math.abs(o.z))) + 1) * fit.px * 0.82;
      const tall = Math.max(0, ...p.piles.map((x) => x.n)) * 0.1744 * fit.px * 0.58;
      if (c.y < size.h / 2) from = Math.max(from, c.y + half);
      else to = Math.min(to, c.y - half - tall);
    });
    return { y: (from + to) / 2, room: to - from };
  }, [laid, players, n, size.w, size.h]);

  return (
    <div className="tvt tvt-live" ref={box} data-ready={ready ? '' : undefined} data-ends={n > 2 && seatAngles(n).some((d) => Math.abs(bulge(Math.sin((d * Math.PI) / 180))) < 0.35) ? '' : undefined}>
      <canvas key={look} className="tvt-gl" ref={canvas} aria-hidden />
      {laid && mid && (
        <>
          <div className="tvt-print" data-tight={mid.room < 190 ? '' : undefined} style={{ position: 'absolute', left: '50%', top: mid.y, transform: 'translate(-50%, -50%)', ['--tvt-room' as string]: `${Math.round(mid.room)}px` } as CSSProperties}>{children}</div>
          {seats.map((s, i) => {
            const at = plateAt(laid.seats[i]);
            return (
              <div
                key={s.id}
                className={`tvt-seat${s.id === leaderId ? ' is-leader' : ''}${s.out ? ' is-out' : ''}`}
                style={{
                  left: Math.round(at.x - plateW / 2),
                  top: Math.round(at.y - plateH / 2),
                  width: Math.round(plateW),
                  height: Math.round(plateH),
                  fontSize: Math.round(plateFs * 10) / 10,
                }}
              >
                {pops.filter((x) => x.id === s.id).map((x) => (
                  <span key={x.key} className={`tvt-pop ${x.units > 0 ? 'pos' : 'neg'}`} data-low={at.y > size.h / 2 ? '' : undefined}>
                    {x.units > 0 ? '+' : '−'}{money(Math.round(Math.abs(x.units) * unitValue * 100) / 100, currency)}
                  </span>
                ))}
                <span className="tvt-face" style={{ width: Math.round(plateH * 0.82), height: Math.round(plateH * 0.82), fontSize: Math.round(plateH * 0.56) }}><i>{s.emoji || s.name.slice(0, 1)}</i></span>
                <span className="tvt-who">
                  <span className="tvt-name">{s.name}</span>
                  <span className="tvt-stack">
                    {money(s.stackMoney ?? s.amount, currency)}
                    {s.net !== null && Math.abs(s.net) > 0.004 && (
                      <small className={s.net >= 0 ? 'pos' : 'neg'}>
                        {s.net >= 0 ? '+' : '−'}{money(Math.abs(s.net), currency)}
                      </small>
                    )}
                    {s.out && <small>{t('tv.seatLeft')}</small>}
                  </span>
                </span>
              </div>
            );
          })}
        </>
      )}
    </div>
  );
}

export default memo(TvTableLive);
