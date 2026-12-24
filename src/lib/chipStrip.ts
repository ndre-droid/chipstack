import type { FoundStack } from './chipScan.ts';
import type { Pixels } from './seamEye.ts';

/**
 * The picture half of the photo count: getting pixels out of a photo, for the phone to
 * measure (lib/seamEye) and for Claude to look at closely, where a chip edge that was eight
 * pixels high in the photo is fifty pixels high on the strip.
 *
 * Everything is cut from the full photo, never from the small copy the stacks were
 * found on — that is the whole trick. See lib/chipScan.ts for the reasoning.
 */

/** a strip on the sheet: its height, its width, and the room the ruler takes beside it */
const STRIP_H = 1130;
const STRIP_W = 186;
const RULER = 60;
const HEAD = 44;
/** strips per picture: more and they get too narrow, fewer and it costs more looks */
export const STRIPS_PER_SHEET = 4;
/** longest side a photo is worked on at; a 50-megapixel one would not fit in memory */
const PHOTO_MAX = 4096;
/** chip width over chip height, 39 mm to 3.3 mm */
const CHIP_RATIO = 11.8;

export interface Strip {
  canvas: HTMLCanvasElement;
  /** how much of the height is picture (a short stack is not blown up without limit) */
  used: number;
  /** how high one chip should be on the ruler, 0–100, from the width of the stack */
  chip: number;
  /** where on the strip (in its own pixels) the two points of the stack are */
  from: number;
  to: number;
}

const canvasOf = (w: number, h: number) => {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return c;
};

/** Decode a photo the right way up, no larger than it needs to be (`scale` says by how much). */
export async function loadPhoto(file: Blob): Promise<HTMLCanvasElement & { scale: number }> {
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const k = Math.min(1, PHOTO_MAX / Math.max(bitmap.width, bitmap.height));
  const c = Object.assign(canvasOf(bitmap.width * k, bitmap.height * k), { scale: k });
  // read from more often than drawn: stay out of the graphics card
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.imageSmoothingQuality = 'high';
  g.drawImage(bitmap, 0, 0, c.width, c.height);
  bitmap.close?.();
  return c;
}

/** The photo as lib/seamEye wants it: any rectangle of it, on demand. */
export const pixelsOf = (photo: HTMLCanvasElement): Pixels => {
  const g = photo.getContext('2d')!;
  return { width: photo.width, height: photo.height, get: (x, y, w, h) => g.getImageData(x, y, w, h) };
};

/** A copy with at most this many pixels. */
export function shrink(photo: HTMLCanvasElement, pixels: number): HTMLCanvasElement {
  const k = Math.min(1, Math.sqrt(pixels / (photo.width * photo.height)));
  const c = canvasOf(photo.width * k, photo.height * k);
  const g = c.getContext('2d')!;
  g.imageSmoothingQuality = 'high';
  g.drawImage(photo, 0, 0, c.width, c.height);
  return c;
}

export const toJpeg = (c: HTMLCanvasElement, quality = 0.92) =>
  new Promise<Blob>((done, fail) => c.toBlob((b) => (b ? done(b) : fail(new Error('no picture'))), 'image/jpeg', quality));

/**
 * One narrow upright strip down the front of a stack.
 *
 * `offset` moves it sideways, in stack widths, so that two strips of the same stack are
 * two different pictures: a scratch or a reflection that fools one of them is not on
 * the other. The strip follows the lean of the stack, so a photo held at an angle
 * still gives level seams.
 */
export function cutStrip(photo: HTMLCanvasElement, s: FoundStack, offset: number): Strip {
  const W = photo.width;
  const H = photo.height;
  const ax = (s.top[0] / 1000) * W;
  const ay = (s.top[1] / 1000) * H;
  const width = (s.width / 1000) * W;
  let dx = (s.bottom[0] / 1000) * W - ax;
  let dy = (s.bottom[1] / 1000) * H - ay;
  let length = Math.hypot(dx, dy);
  if (length < 2) {
    dx = 0;
    dy = length = Math.max(2, width / CHIP_RATIO);
  }
  // down the stack, and (uy, -ux) to the right of it
  const ux = dx / length;
  const uy = dy / length;
  const chip = width / CHIP_RATIO;
  const pad = Math.max(2 * chip, 0.016 * H);
  const long = length + 2 * pad;
  const k = Math.min(6, STRIP_H / long);
  const across = Math.min(0.3 * width, STRIP_W / k);
  const canvas = canvasOf(STRIP_W, STRIP_H);
  const g = canvas.getContext('2d', { willReadFrequently: true })!;
  g.fillStyle = '#777';
  g.fillRect(0, 0, STRIP_W, STRIP_H);
  g.imageSmoothingQuality = 'high';
  const kx = STRIP_W / across;
  const ox = ax - ux * pad - uy * (offset * width);
  const oy = ay - uy * pad + ux * (offset * width);
  g.setTransform(
    uy * kx, ux * k, -ux * kx, uy * k,
    (-ox * uy + oy * ux) * kx + STRIP_W / 2,
    (-ox * ux - oy * uy) * k,
  );
  g.drawImage(photo, 0, 0);
  g.setTransform(1, 0, 0, 1, 0, 0);
  const used = Math.min(STRIP_H, Math.round(long * k));
  liftSeams(g, STRIP_W, used, Math.max(3, 0.6 * chip * k));
  if (used < STRIP_H) {
    g.fillStyle = '#fff';
    g.fillRect(0, used, STRIP_W, STRIP_H - used);
  }
  return { canvas, used, chip: +(((0.95 * chip * k) / STRIP_H) * 100).toFixed(1), from: pad * k, to: (pad + length) * k };
}

/**
 * Make the seams stand out: take the slow changes of brightness down the strip away
 * (the lamp above the table lights the top chips more than the bottom ones), stretch
 * what is left, and keep the colour of the chips so that they can still be told apart.
 */
function liftSeams(g: CanvasRenderingContext2D, w: number, h: number, sigma: number) {
  const image = g.getImageData(0, 0, w, h);
  const d = image.data;
  const light = new Float32Array(w * h);
  for (let i = 0, p = 0; i < light.length; i++, p += 4) light[i] = 0.299 * d[p] + 0.587 * d[p + 1] + 0.114 * d[p + 2];
  const slow = Float32Array.from(light);
  const r = Math.max(1, Math.round(sigma));
  const col = new Float32Array(h);
  for (let pass = 0; pass < 3; pass++) {
    for (let x = 0; x < w; x++) {
      let sum = 0;
      for (let y = -r; y <= r; y++) sum += slow[Math.min(h - 1, Math.max(0, y)) * w + x];
      for (let y = 0; y < h; y++) {
        col[y] = sum / (2 * r + 1);
        sum += slow[Math.min(h - 1, y + r + 1) * w + x] - slow[Math.max(0, y - r) * w + x];
      }
      for (let y = 0; y < h; y++) slow[y * w + x] = col[y];
    }
  }
  const spread: number[] = [];
  for (let i = 0; i < light.length; i += 7) spread.push(Math.abs(light[i] - slow[i]));
  spread.sort((a, b) => a - b);
  const gain = 46 / Math.max(4, spread[Math.floor(spread.length * 0.92)]);
  for (let i = 0, p = 0; i < light.length; i++, p += 4) {
    const lifted = 0.35 * light[i] + 0.65 * Math.min(255, Math.max(0, 128 + (light[i] - slow[i]) * gain));
    const by = lifted - light[i];
    d[p] += by;
    d[p + 1] += by;
    d[p + 2] += by;
  }
  g.putImageData(image, 0, 0);
}

/** Up to four strips side by side, each with its number above and a ruler beside it. */
export function stripSheet(strips: Strip[]): HTMLCanvasElement {
  const w = STRIP_W + RULER;
  const c = canvasOf(w * strips.length, STRIP_H + HEAD);
  const g = c.getContext('2d')!;
  g.fillStyle = '#fff';
  g.fillRect(0, 0, c.width, c.height);
  strips.forEach((s, i) => {
    const x = i * w + RULER - 6;
    g.drawImage(s.canvas, x, HEAD);
    g.fillStyle = '#000';
    g.fillRect(x, 2, 46, 38);
    g.fillStyle = '#fff';
    g.font = '700 30px Arial';
    g.textAlign = 'center';
    g.fillText(String(i + 1), x + 23, 32);
    g.fillStyle = '#000';
    g.font = '600 17px Arial';
    g.textAlign = 'right';
    for (let p = 0; p <= 100; p += 2) {
      const y = HEAD + (p / 100) * STRIP_H;
      const tick = p % 10 ? 6 : 12;
      g.fillRect(x - tick - 2, y - 1, tick, p % 10 ? 1 : 2);
      if (p % 10 === 0) g.fillText(String(p), x - 17, Math.min(STRIP_H + 40, Math.max(60, y + 6)));
    }
  });
  return c;
}

/** The photo with every stack outlined and numbered, small enough to keep. */
export function outlined(photo: HTMLCanvasElement, stacks: FoundStack[], accent = '#e8b84a', ink = '#1a1405'): string {
  const c = shrink(photo, 900_000);
  const g = c.getContext('2d')!;
  const X = (v: number) => (v / 1000) * c.width;
  const Y = (v: number) => (v / 1000) * c.height;
  g.lineJoin = 'round';
  stacks.forEach((s, i) => {
    const half = X(s.width) / 2;
    const r = Math.max(13, c.width / 44);
    g.lineWidth = Math.max(3, c.width / 320);
    g.strokeStyle = accent;
    g.beginPath();
    g.moveTo(X(s.top[0]) - half, Y(s.top[1]));
    g.lineTo(X(s.top[0]) + half, Y(s.top[1]));
    g.lineTo(X(s.bottom[0]) + half, Y(s.bottom[1]));
    g.lineTo(X(s.bottom[0]) - half, Y(s.bottom[1]));
    g.closePath();
    g.stroke();
    const cy = Math.max(r + 2, Y(s.top[1]) - r * 1.6);
    g.fillStyle = accent;
    g.beginPath();
    g.arc(X(s.top[0]), cy, r, 0, 7);
    g.fill();
    g.fillStyle = ink;
    g.font = `700 ${Math.round(r * 1.3)}px Arial`;
    g.textAlign = 'center';
    g.fillText(String(i + 1), X(s.top[0]), cy + r * 0.46);
  });
  return c.toDataURL('image/jpeg', 0.8);
}

/**
 * The strip as the person sees it when a count has to be checked: with a tick at every
 * edge the phone has found, numbered from the bottom, so that a chip too many or too few
 * can be seen instead of counted again.
 */
export function stripPicture(s: Strip, rungs: number[] = []): string {
  const side = rungs.length ? 40 : 0;
  const c = canvasOf(STRIP_W + side, s.used);
  const g = c.getContext('2d')!;
  g.fillStyle = '#12201c';
  g.fillRect(0, 0, c.width, c.height);
  g.drawImage(s.canvas, 0, 0, STRIP_W, s.used, side, 0, STRIP_W, s.used);
  const chips = rungs.length - 1;
  const y = (r: number) => s.from + r * (s.to - s.from);
  g.textAlign = 'center';
  rungs.forEach((r, i) => {
    g.fillStyle = '#ffd479';
    g.fillRect(side - 9, y(r) - 1.5, 21, 3);
    if (i === chips) return;
    const high = y(rungs[i + 1]) - y(r);
    const n = chips - i;
    // every chip has its number while there is room for it, else every fifth
    if (high < 17 && n % 5 && n !== chips) return;
    g.font = `700 ${Math.round(Math.min(20, Math.max(14, high * 0.8)))}px Arial`;
    g.fillText(String(n), 15, y(r) + high / 2 + 6);
  });
  return c.toDataURL('image/jpeg', 0.82);
}
