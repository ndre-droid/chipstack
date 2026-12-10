import { DEFAULT_TV_SCREEN, fitScale, normalizeTvScreen, sameTvScreen, tvShape } from './tvScreen.ts';

/**
 * The phone's preview is laid out on the TV's reported canvas. That report comes
 * over the wire from a TV browser, so whatever it carries must turn into a canvas
 * that can be drawn — never 0x0, never a 40 000 px monster — and the fit must
 * shrink the picture uniformly so the arrangement keeps its proportions.
 */

let failures = 0;
function check(label: string, ok: boolean, detail = '') {
  if (ok) {
    console.log(`  ok   ${label}`);
  } else {
    failures++;
    console.log(`  FAIL ${label}${detail ? ` — ${detail}` : ''}`);
  }
}
const eq = (label: string, got: unknown, want: unknown) =>
  check(label, Object.is(got, want), `got ${String(got)}, want ${String(want)}`);

console.log('\na report is taken as sent when it is a plausible screen');
const lg = normalizeTvScreen({ w: 1920, h: 1080, scale: 1 });
eq('width', lg.w, 1920);
eq('height', lg.h, 1080);
eq('scale', lg.scale, 1);
eq('fractional px rounded', normalizeTvScreen({ w: 1536.4, h: 864.6, scale: 1.25 }).h, 865);
eq('zoom kept to 2 decimals', normalizeTvScreen({ w: 1280, h: 720, scale: 1.234 }).scale, 1.23);

console.log('\nanything else falls back to the living-room default');
for (const bad of [null, undefined, {}, { w: 0, h: 0 }, { w: 'x', h: 1080 }, { w: 99999, h: 1080 }, { w: 1920 }]) {
  check(`fallback for ${JSON.stringify(bad)}`, sameTvScreen(normalizeTvScreen(bad), DEFAULT_TV_SCREEN));
}
eq('a nonsense zoom becomes 1, the screen is kept', normalizeTvScreen({ w: 1920, h: 1080, scale: 40 }).scale, 1);

console.log('\nthe fit shrinks, never grows, and keeps the shape');
const k = fitScale(lg, 915, 412);
eq('landscape phone: height is the limit', Math.round(k * 1000) / 1000, Math.round((412 / 1080) * 1000) / 1000);
eq('portrait phone: width is the limit', fitScale(lg, 412, 915), 412 / 1920);
eq('a window bigger than the TV is not blown up', fitScale(lg, 3840, 2160), 1);
eq('an empty box does not divide by zero', fitScale(lg, 0, 0), 1);

console.log('\nwide vs tall follows the CANVAS, not the window');
eq('16:9 is wide', tvShape({ w: 1920, h: 1080 }), 'wide');
eq('square counts as tall (as max-aspect-ratio: 1/1 did)', tvShape({ w: 1000, h: 1000 }), 'tall');
eq('portrait is tall', tvShape({ w: 1080, h: 1920 }), 'tall');

if (failures) {
  console.log(`\n${failures} check(s) failed`);
  process.exit(1);
}
console.log('\nall checks passed');
