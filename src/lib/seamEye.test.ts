import { measure, type Pixels, type Spot } from './seamEye.ts';

/**
 * The phone's eye, on stacks that are drawn here: cylinders with a rounded edge, seen from
 * a given height through a given lens. Real accuracy is measured on rendered photos (see
 * the spec); this makes sure that the geometry stays right.
 */
let failed = 0;
const ok = (cond: boolean, label: string) => {
  if (cond) console.log(`  ok   ${label}`);
  else { failed++; console.error(`  FAIL ${label}`); }
};

type Rgb = [number, number, number];
const COLOR: Record<string, Rgb> = { red: [150, 45, 35], green: [40, 125, 70], purple: [105, 50, 130], black: [38, 38, 42] };
const TABLE: Rgb = [70, 52, 38];
const R = 19.5;
const T = 3.3;

/** One photo of several stacks (bottom to top), and where the network would say they stand. */
function scene(stacks: string[][], { deg = 20, far = 320, focal = 1900, noise = 3, slip = [0, 0] as [number, number] } = {}) {
  let seed = 11;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  const W = 1500;
  const H = 900;
  const data = new Uint8ClampedArray(W * H * 4);
  const tilt = (deg * Math.PI) / 180;
  const cam = { y: -far * Math.cos(tilt), z: far * Math.sin(tilt) };
  // the camera looks at the middle of the table, x to the right, y away from it, z up
  const see = (x: number, y: number, z: number) => {
    const dy = y - cam.y;
    const dz = z - cam.z;
    const depth = dy * Math.cos(tilt) - dz * Math.sin(tilt);
    const up = dy * Math.sin(tilt) + dz * Math.cos(tilt);
    return { u: W / 2 + (focal * x) / depth, v: H * 0.62 - (focal * up) / depth, depth };
  };
  for (let i = 0; i < W * H; i++) data.set([...TABLE, 255], i * 4);
  const spots: Spot[] = [];
  const jig = stacks.map((s) => s.map(() => (rnd() - 0.5) * 0.8));
  stacks.forEach((stack, k) => {
    const cx = (k - (stacks.length - 1) / 2) * 45;
    // from the table up, column by column across the visible front of every chip
    stack.forEach((name, i) => {
      const [r, g, b] = COLOR[name];
      const x0 = cx + jig[k][i];
      for (let a = -90; a <= 90; a += 0.12) {
        const th = (a * Math.PI) / 180;
        const light = 0.55 + 0.45 * Math.cos(th);
        const low = see(x0 + R * Math.sin(th), -R * Math.cos(th), i * T);
        const high = see(x0 + R * Math.sin(th), -R * Math.cos(th), (i + 1) * T);
        const u = Math.round(low.u);
        for (let v = Math.floor(high.v); v <= Math.ceil(low.v); v++) {
          const h = (low.v - v) / (low.v - high.v);
          if (h < 0 || h > 1 || u < 0 || u >= W || v < 0 || v >= H) continue;
          const edge = h < 0.12 || h > 0.88 ? 0.35 : h > 0.7 ? 1.25 : 1; // a dark seam, a bright shoulder
          const p = (v * W + u) * 4;
          data[p] = r * light * edge;
          data[p + 1] = g * light * edge;
          data[p + 2] = b * light * edge;
        }
      }
      if (i !== stack.length - 1) return;
      for (let q = 0; q < R; q += 0.05) {
        for (let a = 0; a < 360; a += 0.25) {
          const at = see(x0 + q * Math.sin((a * Math.PI) / 180), q * Math.cos((a * Math.PI) / 180), (i + 1) * T);
          const p = (Math.round(at.v) * W + Math.round(at.u)) * 4;
          const ring = Math.abs(q - 16.5) < 0.3 ? 2 : 1.6; // the face catches the lamp
          data[p] = r * ring;
          data[p + 1] = g * ring;
          data[p + 2] = b * ring;
        }
      }
    });
    const n = stack.length;
    const top = see(cx, -R, n * T);
    const bottom = see(cx, -R, 0);
    const mid = see(cx, -R, (n * T) / 2);
    const chip = (bottom.v - top.v) / n;
    spots.push({
      top: [(top.u / W) * 1000, ((top.v + slip[0] * chip) / H) * 1000],
      bottom: [(bottom.u / W) * 1000, ((bottom.v + slip[1] * chip) / H) * 1000],
      width: ((2 * R * focal) / mid.depth / W) * 1000,
      runs: 1 + stack.filter((c, i) => i && c !== stack[i - 1]).length,
    });
  });
  for (let i = 0; i < data.length; i++) if (i % 4 < 3) data[i] += (rnd() - 0.5) * 2 * noise;
  const photo: Pixels = {
    width: W,
    height: H,
    get: (x, y, w, h) => {
      const out = new Uint8ClampedArray(w * h * 4);
      for (let r = 0; r < h; r++) out.set(data.subarray(((y + r) * W + x) * 4, ((y + r) * W + x + w) * 4), r * w * 4);
      return { data: out, width: w, height: h };
    },
  };
  return { photo, spots, focal };
}
const pile = (color: string, n: number) => Array.from({ length: n }, () => color);
const counts = async (s: ReturnType<typeof scene>) => measure(s.photo, s.spots, s.focal);
const said = (m: Awaited<ReturnType<typeof counts>>) => m.map((s) => s.counts[0].n).join();

console.log('\nstacks from the side');
{
  const m = await counts(scene([pile('red', 5), pile('green', 12), pile('purple', 19), pile('black', 1)]));
  ok(said(m) === '5,12,19,1', `one, five, twelve and nineteen chips (${said(m)})`);
  ok(m.every((s) => Math.abs(s.angle - 17) < 7), `it knows how high the phone was held (${m.map((s) => s.angle.toFixed(0)).join()})`);
  ok(m.every((s) => Math.abs(s.counts.reduce((a, c) => a + c.p, 0) - 1) < 1e-9), 'the chances add up to one');
  const twelve = m[1].counts[0].rungs;
  ok(twelve.length === 13 && Math.abs(twelve[0]) < 0.06 && Math.abs(twelve[12] - 1) < 0.06, 'and it can show every edge it has counted');
  ok(twelve.slice(1).every((r, i) => r > twelve[i]), 'from top to bottom');
}
{
  const m = await counts(scene([pile('green', 3), pile('red', 14)], { deg: 8 }));
  ok(said(m) === '3,14', `almost level with the table (${said(m)})`);
  const n = await counts(scene([pile('green', 6), pile('red', 14)], { deg: 34, far: 280 }));
  ok(said(n) === '6,14', `from higher up, and close, where the lower chips look flatter (${said(n)})`);
}
{
  // the way the network's points are off: the upper one a little low, the lower one a little high
  const m = await counts(scene([pile('red', 7), pile('green', 11), pile('purple', 16)], { slip: [0.35, -0.2] }));
  ok(said(m) === '7,11,16', `points that are a third of a chip off (${said(m)})`);
  const dark = await counts(scene([pile('black', 8), pile('black', 13)], { noise: 9 }));
  ok(said(dark) === '8,13', `black chips in a noisy photo (${said(dark)})`);
}

console.log('\nseveral colours in one stack');
{
  /** the colour a chip was painted in, judged by what was measured on it */
  const nearest = (paint: number[]) => {
    const share = (c: number[]) => c.map((v) => v / (c[0] + c[1] + c[2]));
    const far = (a: number[], b: number[]) => { const [p, q] = [share(a), share(b)]; return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) + 0.002 * Math.abs(Math.max(...a) - Math.max(...b)); };
    return Object.keys(COLOR).reduce((x, y) => (far(paint, COLOR[y]) < far(paint, COLOR[x]) ? y : x));
  };
  // from the table up, as `scene` wants it; the counts go from the top down
  const stacks = [
    [...pile('green', 9), ...pile('purple', 3)],
    [...pile('red', 4), 'black'],
    ['red', 'green', 'red', 'black', 'red', 'green', 'purple', 'red', 'green', 'red', 'black', 'black', 'green'],
  ];
  const m = await counts(scene(stacks, { deg: 14 }));
  ok(said(m) === '12,5,13', `however often the colour changes (${said(m)})`);
  const read = m.map((s) => s.counts[0].paint.map(nearest));
  stacks.forEach((s, i) => ok(read[i].join() === [...s].reverse().join(), `every chip has its own colour (${read[i].map((c) => c[0]).join('')})`));
  ok(m.every((s) => s.counts.every((c) => c.paint.length === c.n && c.rungs.length === c.n + 1)), 'also for the numbers that were not the likeliest');
}

console.log('\nnothing to see');
{
  const s = scene([pile('red', 5)]);
  ok((await measure(s.photo, [], s.focal)).length === 0, 'no stacks, no counts');
  const edge = await measure(s.photo, [{ top: [2, 3], bottom: [3, 60], width: 60 }, { top: [500, 995], bottom: [500, 995], width: 80 }], s.focal);
  ok(edge.length === 2 && edge.every((m) => m.counts.length > 0), 'a stack at the very edge of the photo does not break it');
}

if (failed) { console.error(`seamEye: ${failed} failed`); process.exit(1); }
console.log('\nseamEye: all checks passed');
