import type { CSSProperties, ReactNode } from 'react';
import type { FoundStack, Part, ScanColor } from '../lib/chipScan';

/** what is drawn on one stack */
export interface Mark {
  found: FoundStack;
  /** the edges of its chips, one more than there are in `line`; 0 = top, 1 = table */
  rungs: number[];
  /** every chip, from top to bottom */
  line: ScanColor[];
  /** the same, one entry per colour */
  parts: Part[];
  sure: boolean;
  /** something about it is open */
  doubt: boolean;
}

/** the chips a question is about: these, counted from the top, or the whole stack */
export interface Spot {
  stack: number;
  chips: number[] | null;
}

/**
 * What the phone sees, drawn onto what everybody sees.
 *
 * Every stack gets an outline that lies on its edge, and above it what it is made of. Beside
 * a stack of more than one colour runs a ladder with a rung for every chip in the colour it
 * was taken for: one look says whether the third chip from the top was seen as red or as
 * orange. That is what the numbers alone never showed.
 *
 * With a `spot` the picture moves in on one stack, and everything goes dark except the chips
 * the question is about.
 */
export default function StackMarks({ size, marks, angle, paint, faded, still, spot, children }: {
  /** of the screen, in its own pixels */
  size: { w: number; h: number };
  marks: Mark[];
  /** how far from above the table is seen, in degrees */
  angle: number;
  paint: (c: ScanColor) => string;
  faded?: boolean;
  /** the picture stands still: no gliding from place to place */
  still?: boolean;
  spot?: Spot | null;
  /** the picture itself */
  children: ReactNode;
}) {
  const stacks = marks.map((m) => {
    const w = (m.found.width / 1000) * size.w;
    const at = (p: [number, number]) => [(p[0] / 1000) * size.w, (p[1] / 1000) * size.h];
    const [x0, y0] = at(m.found.top);
    const [x1, y1] = at(m.found.bottom);
    // a rim is a circle seen from the side: its front hangs lower than its two ends
    const bow = (w / 2) * Math.sin((Math.min(60, Math.max(2, angle)) * Math.PI) / 180);
    const tall = Math.max(4, y1 - y0);
    return { ...m, w, x: x0, y: y0, dx: x1 - x0, tall, bow };
  });
  /** the edge of the chips between two rungs, as the camera sees it; around the top of the stack */
  const band = (s: (typeof stacks)[number], from: number, to: number) => {
    const end = (v: number, side: number) => `${(s.dx * v + (side * s.w) / 2).toFixed(1)} ${(s.tall * v - s.bow).toFixed(1)}`;
    const arc = `A ${(s.w / 2).toFixed(1)} ${s.bow.toFixed(1)} 0 0`;
    return `M ${end(from, -1)} ${arc} 0 ${end(from, 1)} L ${end(to, 1)} ${arc} 1 ${end(to, -1)} Z`;
  };

  // move in on the stack in question, until its chips can be told apart from a chair away
  const near = spot ? stacks[spot.stack] : undefined;
  let zoom: CSSProperties | undefined;
  if (near) {
    // between the name at the top and the answers at the bottom
    const from = Math.min(96, size.h * 0.16);
    const room = size.h - from - Math.min(300, size.h * 0.46);
    const k = Math.min(3.2, Math.max(0.5, Math.min((size.w * 0.62) / near.w, room / (near.tall + 2 * near.bow))));
    const cx = near.x + near.dx / 2;
    const cy = near.y + (near.tall - 2 * near.bow) / 2;
    // in the middle, unless the picture would end before the screen does
    const edge = Math.max(0, 8 - (near.x - near.w / 2 - LADDER + Math.min(0, near.dx)) * k);
    const x = k < 1 ? size.w / 2 - cx * k : Math.max(size.w * (1 - k), Math.min(edge, size.w / 2 - cx * k));
    zoom = { transform: `translate(${x}px, ${from + room / 2 - cy * k}px) scale(${k})` };
  }
  /** is there room for the ladder on the left of this stack, or at least more than on the right? */
  const left = (s: (typeof stacks)[number]) => {
    const gap = (side: -1 | 1) => Math.min(side < 0 ? s.x : size.w - s.x, ...stacks.map((o) => (o !== s && Math.sign(o.x - s.x) === side ? Math.abs(o.x - s.x) - o.w / 2 : Infinity))) - s.w / 2;
    return gap(-1) > LADDER || gap(-1) >= gap(1);
  };

  return (
    <div className="lv-scene" style={zoom}>
      {children}
      <svg className={`lv-marks ${faded ? 'is-taken' : ''} ${still ? 'is-still' : ''}`} viewBox={`0 0 ${size.w} ${size.h}`} aria-hidden>
        {near && (
          <>
            <mask id="lv-spot">
              <rect x={-size.w} y={-size.h} width={size.w * 3} height={size.h * 3} fill="#fff" />
              <g transform={`translate(${near.x} ${near.y})`} fill="#000">
                {(spot!.chips ?? [0]).map((i) => <path key={i} d={spot!.chips ? band(near, near.rungs[i], near.rungs[i + 1]) : band(near, 0, 1)} />)}
              </g>
            </mask>
            <rect x={-size.w} y={-size.h} width={size.w * 3} height={size.h * 3} fill="#000" opacity=".66" mask="url(#lv-spot)" />
          </>
        )}
        {stacks.map((s, i) => (near && s !== near ? null : (
          <g key={i} className={`lv-stack ${s.sure ? 'is-sure' : ''} ${s.doubt ? 'is-doubt' : ''}`} style={{ transform: `translate(${s.x}px, ${s.y}px)` }}>
            {near && spot!.chips
              ? spot!.chips.map((c) => <path key={c} className="lv-edge" d={band(s, s.rungs[c], s.rungs[c + 1])} />)
              : <path className="lv-edge" d={band(s, 0, 1)} />}
            {near && !spot!.chips && s.rungs.slice(1, -1).map((r, k) => <path key={k} className="lv-seam" d={band(s, r, r)} />)}
            {s.parts.length > 1 && <Ladder s={s} left={!!near || left(s)} paint={paint} />}
          </g>
        )))}
      </svg>
      {!near && stacks.map((s, i) => (
        <b key={i} className={`lv-label ${s.sure ? 'is-sure' : ''} ${s.doubt ? 'is-doubt' : ''} ${faded ? 'is-taken' : ''} ${still ? 'is-still' : ''}`}
          style={{ transform: `translate(${s.x}px, ${Math.max(34, s.y - 2 * s.bow - 8)}px) translate(-50%, -100%)` }}>
          {s.parts.map((p) => <span key={p.color}><i style={{ background: paint(p.color) }} />{p.n}</span>)}
          {s.doubt && '?'}
        </b>
      ))}
    </div>
  );
}

/** how much room it takes beside the stack */
const LADDER = 24;
/** One rung for every chip, level with the end of its edge. */
function Ladder({ s, left, paint }: {
  s: { w: number; dx: number; tall: number; bow: number; rungs: number[]; line: ScanColor[] };
  left: boolean;
  paint: (c: ScanColor) => string;
}) {
  const wide = 11;
  // upright, also beside a stack that leans
  const x = left ? Math.min(0, s.dx) - s.w / 2 - wide - 6 : Math.max(0, s.dx) + s.w / 2 + 6;
  const y = (r: number) => s.tall * r - s.bow;
  return (
    <g className="lv-ladder">
      <rect x={x - 1.5} y={y(0) - 1.5} width={wide + 3} height={s.tall + 3} rx="3.5" />
      {s.line.map((c, i) => (
        <rect key={i} x={x} y={y(s.rungs[i]) + 0.5} width={wide} height={Math.max(1.5, y(s.rungs[i + 1]) - y(s.rungs[i]) - 1)} rx="1.2" style={{ fill: paint(c) }} />
      ))}
    </g>
  );
}
