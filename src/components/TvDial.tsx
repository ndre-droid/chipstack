import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';

/**
 * The big screen's clock face: a ring round the level, blinds, countdown and "next",
 * that empties as the level runs down, with a small comet riding its head.
 *
 * Sized by measuring, not by formula: the ring is the circle that just holds the
 * text block (its diagonal), capped by the cell it sits in — every look has its own
 * fonts, and a fixed ratio fitted none of them.
 *
 * Cheap on purpose (a 2022 LG paints this): the arc moves once a second by a step of
 * 1/1200 of a turn on a 20-minute level, too small to see, so it gets NO per-frame
 * transition — one small repaint a second is the whole cost. The only transition is
 * the refill sweep at the start of a level, which lasts under a second.
 */
const R = 46;
const C = 2 * Math.PI * R;

export default function TvDial({
  frac,
  periodKey,
  phase,
  beat = false,
  glow = 0,
  skin,
  children,
}: {
  /** what is left of the period, 0..1 */
  frac: number;
  /** changes when a new period starts (level, break, reset) — triggers the refill */
  periodKey: string;
  /** colour state of the ring */
  phase: 'run' | 'warn' | 'urgent' | 'break';
  /** the last ten seconds: the whole face pulses once a second */
  beat?: boolean;
  /** the last minute: 0..1, the ring's halo grows as the level runs out */
  glow?: number;
  skin: string;
  children: ReactNode;
}) {
  const wrap = useRef<HTMLDivElement>(null);
  const [d, setD] = useState(0);
  const [over, setOver] = useState(0);
  useLayoutEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const cell = (el.closest('.tv-cell') as HTMLElement | null) ?? el.parentElement;
    /* When the cell is too narrow for a circle round the text (a wide face like
       Sci-Fi's in a slim centre column), the text gives way, not the ring: the
       clock's and blinds' size factors are scaled down on this element until the
       circle fits. Bounded passes, like the roster fitter — no endless hunting. */
    const host = el.parentElement ?? el;
    const baseClock = parseFloat(getComputedStyle(host).getPropertyValue('--tv-fs-clock')) || 1;
    const baseBlinds = parseFloat(getComputedStyle(host).getPropertyValue('--tv-fs-blinds')) || 1;
    const baseLevel = parseFloat(getComputedStyle(host).getPropertyValue('--tv-fs-level')) || 1;
    let k = 1;
    let passes = 0;
    let cellKey = '';
    let last = 0;
    const measure = () => {
      const ck = cell ? `${cell.clientWidth}x${cell.clientHeight}` : '';
      if (ck !== cellKey) {
        cellKey = ck;
        passes = 0;
        settle = 0;
      }
      const h = el.offsetHeight;
      const want = Math.hypot(el.offsetWidth, h) * 1.04;
      /* A cell that grows with its content (the tall phone layout: overflow
         visible, height auto) must not cap the ring by its height — the ring shrank
         the text, the cell shrank with it, and round it went until the clock was
         gone. Only a clipping cell has a height worth respecting. */
      const clipsY = !!cell && getComputedStyle(cell).overflowY !== 'visible';
      const screenH = (el.closest('.tv') as HTMLElement | null)?.clientHeight ?? window.innerHeight;
      let cap = cell ? (clipsY ? Math.min(cell.clientWidth, cell.clientHeight) : Math.min(cell.clientWidth, screenH * 0.4)) * 0.97 : want;
      /* The ring is centred on the TEXT, and the text is not always centred in the
         cell: a break adds the cup on top, a house rule or a top moment sits below
         and pushes the dial up. A circle as big as the cell then ran past its top,
         and the cell's overflow:hidden cut the arc off flat (seen on the TV in the
         break). So the cap is twice the distance to the NEAREST edge, with room for
         the outer rims (Casino, Sci-Fi) and the comet's halo. Offsets, not rects:
         the last-ten-seconds beat scales the face and must not resize the ring. */
      if (cell) {
        let x = 0;
        let y = 0;
        let n: HTMLElement | null = el;
        while (n && n !== cell) {
          x += n.offsetLeft;
          y += n.offsetTop;
          n = n.offsetParent as HTMLElement | null;
        }
        if (n === cell) {
          const cx = x + el.offsetWidth / 2 - cell.clientLeft;
          const cy = y + h / 2 - cell.clientTop;
          const room = 2 * Math.min(cx, cell.clientWidth - cx, ...(clipsY ? [cy, cell.clientHeight - cy] : [])) * 0.93;
          if (room > 40) cap = Math.min(cap, room);
        }
      }
      let nk = k;
      if (want > cap * 1.01) nk = k * (cap / want) * 0.985;
      else if (k < 1 && want < cap * 0.9) nk = Math.min(1, k * (cap / want) * 0.97);
      if (Math.abs(nk - k) > 0.004 && passes < 8) {
        passes++;
        k = nk;
        el.style.setProperty('--tv-fs-clock', String(baseClock * k));
        el.style.setProperty('--tv-fs-blinds', String(baseBlinds * k));
        /* the small lines give way too, down to the size they always had — or the
           countdown alone pays for "next" and the wall clock under it */
        el.style.setProperty('--tv-fs-level', String(baseLevel * Math.max(0.74, k)));
        return; // the observer comes back once the text has its new size
      }
      const next = Math.round(Math.min(want, cap));
      if (Math.abs(next - last) > 1) {
        last = next;
        setD(next);
        // the ring reaches past the text block above and below; keep what follows
        // the dial (colour-up, house rule…) outside the circle, not on its line
        setOver(Math.max(0, Math.round((next - h) / 2)));
        /* the margins just set move the dial without resizing anything, which no
           ResizeObserver reports — look once more after that layout */
        if (settle < 4) {
          settle++;
          raf = requestAnimationFrame(() => requestAnimationFrame(measure));
        }
      }
    };
    let settle = 0;
    let raf = 0;
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    if (cell) ro.observe(cell);
    document.fonts?.ready?.then(measure).catch(() => {});
    return () => {
      ro.disconnect();
      cancelAnimationFrame(raf);
    };
  }, []);

  /* The refill: a new period first draws the ring empty, then lets it sweep full. */
  const [stage, setStage] = useState<'idle' | 'empty' | 'sweep'>('idle');
  const seen = useRef(periodKey);
  useLayoutEffect(() => {
    if (seen.current === periodKey) return;
    seen.current = periodKey;
    setStage('empty');
    const a = window.setTimeout(() => setStage('sweep'), 60);
    const b = window.setTimeout(() => setStage('idle'), 1300);
    return () => {
      window.clearTimeout(a);
      window.clearTimeout(b);
    };
  }, [periodKey]);
  const filling = stage === 'empty';

  const f = Math.max(0, Math.min(1, frac));
  const shown = filling ? 0 : f;
  const off = C * (1 - shown);
  const deg = 360 * shown;
  const tail = (len: number) => ({
    opacity: shown > 0.001 ? undefined : 0,
    strokeDasharray: `${Math.min(len, shown * C)} ${C}`,
    strokeDashoffset: -Math.max(0, shown * C - Math.min(len, shown * C)),
  });

  return (
    <div className="tv-dial" ref={wrap} style={over ? { marginTop: over, marginBottom: over } : undefined} data-phase={phase} data-skin={skin} data-sweep={stage === 'sweep' || undefined} data-beat={beat || undefined}>
      {d > 0 && (
        <div className="tv-dial-ring" style={{ width: d, height: d, marginLeft: -d / 2, marginTop: -d / 2 }} aria-hidden>
          <svg viewBox="0 0 100 100" width={d} height={d}>
            <circle className="tv-dial-track" cx="50" cy="50" r={R} />
            {skin === 'casino' && <circle className="tv-dial-outer" cx="50" cy="50" r={R + 2.6} />}
            {skin === 'scifi' && <circle className="tv-dial-hud" cx="50" cy="50" r={R + 2.8} />}
            <g transform="rotate(-90 50 50)">
              {/* the last minute: a soft halo round the arc that thickens towards zero —
                  two wide faint strokes, no blur filter (one repaint a second) */}
              {glow > 0 && shown > 0.001 && (
                <g className="tv-dial-halo" style={{ opacity: Math.min(1, glow) }}>
                  <circle cx="50" cy="50" r={R} style={{ strokeDasharray: `${C} ${C}`, strokeDashoffset: off, strokeWidth: 3 + 5 * glow }} />
                  <circle cx="50" cy="50" r={R} style={{ strokeDasharray: `${C} ${C}`, strokeDashoffset: off, strokeWidth: 1.5 + 2.5 * glow }} />
                </g>
              )}
              {/* a zero-length dash with a round cap still paints a dot at twelve */}
              <circle
                className="tv-dial-arc"
                cx="50" cy="50" r={R}
                style={{ strokeDasharray: `${C} ${C}`, strokeDashoffset: off, opacity: shown > 0.001 || stage === 'sweep' ? 1 : 0 }}
              />
              {skin !== 'scifi' && skin !== 'playful' && (
                <>
                  <circle className="tv-dial-tail t3" cx="50" cy="50" r={R} style={tail(C * 0.16)} />
                  <circle className="tv-dial-tail t2" cx="50" cy="50" r={R} style={tail(C * 0.09)} />
                  <circle className="tv-dial-tail t1" cx="50" cy="50" r={R} style={tail(C * 0.04)} />
                </>
              )}
              {skin === 'scifi' && <circle className="tv-dial-ticks" cx="50" cy="50" r={R} />}
            </g>
            {skin === 'pokernacht' && (
              <g className="tv-dial-suits">
                <text x="50" y={50 - R + 1.6}>♠</text>
                <text x={50 + R} y="51.6">♥</text>
                <text x="50" y={50 + R + 1.6}>♣</text>
                <text x={50 - R} y="51.6">♦</text>
              </g>
            )}
            {f > 0.002 && !filling && (
              <g className="tv-dial-comet" style={{ transform: `rotate(${deg}deg)` }}>
                <circle className="halo" cx="50" cy={50 - R} r="3.2" />
                <circle className="core" cx="50" cy={50 - R} r={skin === 'playful' ? 2.4 : 1.5} />
              </g>
            )}
          </svg>
          <div className="tv-dial-glint" />
        </div>
      )}
      {children}
    </div>
  );
}
