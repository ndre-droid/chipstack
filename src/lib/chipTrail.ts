/**
 * The stack trail behind the sparkline. It has to answer "how has this night gone
 * for me?", so it must always reach back to the FIRST counting round — a plain
 * `slice(-N)` answers "the last N rounds" instead, and on a long night the graph
 * quietly turns into a moving window that forgets the early swings.
 *
 * So the cap is enforced by thinning, not by dropping the oldest: once the trail is
 * full, every other interior point goes and the remaining ones keep spanning the
 * whole session at half the resolution. Repeat and the trail grows to the cap,
 * halves, grows again — the span is always the whole night, only the detail fades,
 * oldest-first, which is the part nobody is squinting at anyway.
 */
export type TrailPoint = {
  at: number;
  chips: number;
  /** break-even at the time of this count, in chip units: bought in minus cashed out */
  base?: number;
};

/** how many counting rounds a player's stack trail keeps (sparkline length) */
export const TRAIL_MAX = 60;

/**
 * Halve a full trail while keeping both ends: the first point (where the night
 * started) and the last (where it stands now) are the two the reader anchors on.
 */
function thin(trail: TrailPoint[]): TrailPoint[] {
  if (trail.length < 3) return trail;
  const kept: TrailPoint[] = [trail[0]];
  // interior points, every other one
  for (let i = 2; i < trail.length - 1; i += 2) kept.push(trail[i]);
  kept.push(trail[trail.length - 1]);
  return kept;
}

/** Append a counting round to a player's trail, keeping it inside the cap. */
export function pushTrail(trail: TrailPoint[] | undefined, point: TrailPoint, max = TRAIL_MAX): TrailPoint[] {
  const next = [...(trail ?? []), point];
  return next.length > max ? thin(next) : next;
}

/** Break-even for a player right now, in chip units. */
export function breakEven(p: { buyIn?: number; cashOut?: number }, unitValue: number): number {
  return unitValue > 0 ? Math.round(Math.max(0, (p.buyIn || 0) - (p.cashOut || 0)) / unitValue) : 0;
}

/**
 * The night as distance from break-even, one value per count — and one for right now
 * when the stack or the buy-in moved since the last count.
 *
 * Every point is read against the break-even of ITS moment. The line used to compare
 * old stacks with today's buy-in, so a player who was 8,50 € up and bought another
 * 10 € got a red line next to a green "+8,50 €". Points from before `base` was kept
 * fall back to today's buy-in, which is what they were always drawn against.
 */
export function netTrail(trail: TrailPoint[] | undefined, chips: number | undefined, base: number): number[] {
  const net = (trail ?? []).map((p) => p.chips - (p.base ?? base));
  if (net.length && chips !== undefined) {
    const now = chips - base;
    if (net[net.length - 1] !== now) net.push(now);
  }
  return net;
}
