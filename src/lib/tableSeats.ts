/**
 * Where people sit on the wall, and how tall their piles are (TvTable).
 *
 * Pure numbers, no React: the picture is only right if these are, and they are the
 * part a test can check without a browser.
 */

/** Seat angles in degrees, 0 = right, clockwise; symmetrical about the upright. */
export function seatAngles(n: number): number[] {
  if (n <= 0) return [];
  if (n === 1) return [90];
  if (n === 2) return [270, 90];
  if (n === 3) return [218, 322, 90];
  if (n === 4) return [220, 320, 40, 140];
  if (n === 6) return [214, 270, 326, 34, 90, 146]; // three a side: nobody sits off the end
  if (n % 2 === 0) return Array.from({ length: n }, (_, i) => 180 + (i * 360) / n);
  return Array.from({ length: n }, (_, i) => 90 + ((i - (n - 1) / 2) * 360) / n + 180);
}

/** Pushed out towards the corners, because a poker table is a stadium, not an ellipse. */
export const bulge = (v: number) => Math.sign(v) * Math.abs(v) ** 0.72;

/** Three piles; how tall says how the stack compares to the average. */
export function pileHeights(chips: number, avg: number): number[] {
  if (!(chips > 0) || !(avg > 0)) return [];
  const h = (chips / avg) * 5;
  return [1, 0.72, 0.45].map((k) => Math.max(1, Math.min(12, Math.round(h * k))));
}
