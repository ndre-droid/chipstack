import { memo, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import type { Denomination } from '../types';
import { useFmt, useT } from '../lib/i18n';
import { bulge, pileHeights, seatAngles } from '../lib/tableSeats';
import Chip from './Chip';
import Chip3D from './Chip3D';

/**
 * The cash game's centre: the table itself, seen from above.
 *
 * With the blind timer off there is no countdown to put in the middle of the wall —
 * the screen showed "5 / 10" and a lot of dark around it, while the names sat in a
 * list at the edge. Here the players sit where players sit, each with a pile whose
 * HEIGHT is their share of the average stack, and the blinds are on the felt.
 *
 * Nothing here moves on its own: it is redrawn when a stack is counted or somebody
 * joins, and the chips are the same cached bitmaps the rest of the app uses — so it
 * costs a TV browser one paint.
 */
export interface TvSeat {
  id: string;
  name: string;
  emoji: string;
  amount: number;
  stackMoney: number | null;
  net: number | null;
  out: boolean;
  chips: number;
}

function TvTable({
  seats,
  leaderId,
  chips,
  currency,
  children,
}: {
  seats: TvSeat[];
  leaderId: string | null;
  /** the chips in play — the piles borrow their colours */
  chips: Denomination[];
  currency: string;
  /** what is printed on the felt: level, blinds, next, clock */
  children: ReactNode;
}) {
  const t = useT();
  const { money } = useFmt();
  const ref = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => setBox((b) => (b.w === el.clientWidth && b.h === el.clientHeight ? b : { w: el.clientWidth, h: el.clientHeight }));
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const n = seats.length;
  const k = n > 8 ? 0.68 : n > 6 ? 0.82 : 1;
  const spots = seatAngles(n).map((deg) => {
    const a = (deg * Math.PI) / 180;
    return { x: bulge(Math.cos(a)), y: bulge(Math.sin(a)) };
  });
  /* the plate: wide enough for the longest "stack + result" at the table */
  const plateW = Math.min(430, box.w * 0.3) * k;
  const plateH = plateW * 0.32;
  const edge = 0.985;
  const maxX = Math.max(0.6, ...spots.map((p) => Math.abs(p.x)));
  const maxY = Math.max(0.6, ...spots.map((p) => Math.abs(p.y)));
  // as big as it gets with every plate still inside the panel, and still table-shaped
  const roomW = Math.max(0, Math.min(box.w, (box.w - plateW) / (maxX * edge)));
  const roomH = Math.max(0, Math.min(box.h, (box.h - plateH) / (maxY * edge)));
  const tableH = Math.min(roomH, roomW / 1.5);
  const tableW = Math.min(roomW, tableH * 1.95);
  const playing = seats.filter((s) => !s.out);
  const worth = (s: TvSeat) => (s.stackMoney !== null ? s.stackMoney : s.out ? 0 : s.amount);
  const avg = playing.length ? playing.reduce((a, s) => a + worth(s), 0) / playing.length : 0;
  /* big, middle, small: three colours that look like a stack rather than a sample card */
  const sorted = [...chips].sort((a, b) => b.value - a.value);
  const pick = sorted.length <= 3 ? sorted : [sorted[Math.floor(sorted.length / 3)], sorted[Math.floor((2 * sorted.length) / 3)], sorted[sorted.length - 1]];
  const chipPx = Math.round(plateW * 0.19);
  const pileW = chipPx * pick.length;
  const pileH = chipPx * 1.05;
  const longest = Math.max(1, ...seats.map((s) => (money(s.stackMoney ?? s.amount, currency) + (s.net ? ` +${money(Math.abs(s.net), currency)}` : '')).length));
  const plateFs = plateH * 0.3 * Math.min(1, 15 / longest);

  return (
    <div className="tvt" ref={ref} data-ends={n > 2 && spots.some((p) => Math.abs(p.y) < 0.35) ? '' : undefined}>
      {tableW > 0 && (
        <>
          <div className="tvt-rail" style={{ width: tableW, height: tableH }}>
            <div className="tvt-felt">
              <div className="tvt-line" />
              <div className="tvt-print">{children}</div>
            </div>
          </div>
          {seats.map((s, i) => {
            const x = spots[i].x * (tableW / 2) * edge;
            const y = spots[i].y * (tableH / 2) * edge;
            // the chips go in front of the player: inwards until they clear the plate
            const side = Math.abs(spots[i].y) < 0.35;
            const px = side ? x - Math.sign(x) * ((plateW + pileW) / 2 + 10) : x * 0.78;
            const py = side ? y : y - Math.sign(y) * ((plateH + pileH) / 2 + 12);
            const heights = pileHeights(s.out ? 0 : worth(s), avg);
            return (
              <div key={s.id} className="tvt-spot">
                {heights.length > 0 && (
                  <div
                    className="tvt-piles"
                    style={{ left: `calc(50% + ${Math.round(px)}px)`, top: `calc(50% + ${Math.round(py + pileH / 2)}px)` }}
                    aria-hidden
                  >
                    {pick.map((d, j) => (
                      <span className="tvt-pile" key={d.id} style={{ ['--j' as string]: j } as CSSProperties}>
                        <Chip3D
                          value={d.value}
                          color={d.color}
                          accent={d.accent}
                          size={chipPx}
                          view="stack"
                          discs={heights[j]}
                          fallback={<Chip value={d.value} color={d.color} accent={d.accent} size={chipPx} art="deco" />}
                        />
                      </span>
                    ))}
                  </div>
                )}
                <div
                  className={`tvt-seat${s.id === leaderId ? ' is-leader' : ''}${s.out ? ' is-out' : ''}`}
                  style={{
                    left: `calc(50% + ${Math.round(x)}px)`,
                    top: `calc(50% + ${Math.round(y)}px)`,
                    width: Math.round(plateW),
                    height: Math.round(plateH),
                    marginLeft: -Math.round(plateW / 2),
                    marginTop: -Math.round(plateH / 2),
                    fontSize: Math.round(plateFs * 10) / 10,
                  }}
                >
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
              </div>
            );
          })}
        </>
      )}
    </div>
  );
}

export default memo(TvTable);
