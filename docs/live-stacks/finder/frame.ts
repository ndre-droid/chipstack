import type { Frame } from '../../../src/lib/phoneEye.ts';
export type { Frame };
/** area mean when it gets smaller, bilinear when it gets larger: about what a canvas does */
export function resample(d: ArrayLike<number>, W: number, H: number, ch: number, x: number, y: number, w: number, h: number, tw: number, th: number) {
  const out = new Uint8ClampedArray(tw * th * 4); const kx = w / tw, ky = h / th;
  const axis = (n: number, k: number, off: number, max: number) => Array.from({ length: n }, (_, i) => { const a = off + i * k, b = a + k; const p: [number, number][] = []; if (k > 1) { for (let q = Math.floor(a); q < b; q++) { const s = Math.min(b, q + 1) - Math.max(a, q); if (s > 0) p.push([Math.min(max - 1, Math.max(0, q)), s / k]); } } else { const c = (a + b) / 2 - 0.5, q = Math.floor(c), f = c - q; p.push([Math.min(max - 1, Math.max(0, q)), 1 - f], [Math.min(max - 1, Math.max(0, q + 1)), f]); } return p; });
  const X = axis(tw, kx, x, W), Y = axis(th, ky, y, H); const row = new Float32Array(tw * 3);
  for (let j = 0; j < th; j++) { row.fill(0); for (const [q, s] of Y[j]) for (let i = 0; i < tw; i++) for (const [r, t] of X[i]) { const o = (q * W + r) * ch, u = s * t; row[i * 3] += d[o] * u; row[i * 3 + 1] += d[o + 1] * u; row[i * 3 + 2] += d[o + 2] * u; } for (let i = 0; i < tw; i++) { const o = (j * tw + i) * 4; out[o] = row[i * 3]; out[o + 1] = row[i * 3 + 1]; out[o + 2] = row[i * 3 + 2]; out[o + 3] = 255; } }
  return { data: out, width: tw, height: th };
}
