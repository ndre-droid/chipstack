/**
 * The surfaces, drawn by the phone itself: cloth, leather, wood. No pictures to download,
 * nothing that is somebody else's.
 *
 * All of them are small tiles made once from numbers; together they take a few
 * milliseconds and a few hundred kB of memory.
 */
import * as THREE from 'three';

/** the same "random" every time: a table that looks different on every start is a table
 *  nobody can compare two pictures of */
function dice(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Smooth noise that repeats at the edges. */
function noise(size: number, cells: number, rnd: () => number): Float32Array {
  const grid = Float32Array.from({ length: cells * cells }, rnd);
  const out = new Float32Array(size * size);
  const k = cells / size;
  for (let y = 0; y < size; y++) {
    const gy = y * k;
    const y0 = Math.floor(gy);
    const ty = gy - y0;
    const sy = ty * ty * (3 - 2 * ty);
    for (let x = 0; x < size; x++) {
      const gx = x * k;
      const x0 = Math.floor(gx);
      const tx = gx - x0;
      const sx = tx * tx * (3 - 2 * tx);
      const at = (i: number, j: number) => grid[((j % cells) * cells + (i % cells)) | 0];
      const top = at(x0, y0) + (at(x0 + 1, y0) - at(x0, y0)) * sx;
      const low = at(x0, y0 + 1) + (at(x0 + 1, y0 + 1) - at(x0, y0 + 1)) * sx;
      out[y * size + x] = top + (low - top) * sy;
    }
  }
  return out;
}

/** Heights to a normal map. */
function normals(height: Float32Array, size: number, strength: number): THREE.DataTexture {
  const px = new Uint8Array(size * size * 4);
  const at = (x: number, y: number) => height[((y + size) % size) * size + ((x + size) % size)];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (at(x - 1, y) - at(x + 1, y)) * strength;
      const dy = (at(x, y - 1) - at(x, y + 1)) * strength;
      const l = 1 / Math.hypot(dx, dy, 1);
      const i = (y * size + x) * 4;
      px[i] = (dx * l * 0.5 + 0.5) * 255;
      px[i + 1] = (dy * l * 0.5 + 0.5) * 255;
      px[i + 2] = (l * 0.5 + 0.5) * 255;
      px[i + 3] = 255;
    }
  }
  return tile(new THREE.DataTexture(px, size, size));
}

function tile<T extends THREE.Texture>(t: T): T {
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.anisotropy = 8;
  t.needsUpdate = true;
  return t;
}

const SUITS: ((c: CanvasRenderingContext2D, s: number) => void)[] = [
  // spade
  (c, s) => {
    c.moveTo(0, -s);
    c.bezierCurveTo(s * 0.25, -s * 0.45, s, -s * 0.1, s * 0.85, s * 0.38);
    c.bezierCurveTo(s * 0.7, s * 0.75, s * 0.25, s * 0.62, s * 0.1, s * 0.4);
    c.quadraticCurveTo(s * 0.12, s * 0.8, s * 0.34, s);
    c.lineTo(-s * 0.34, s);
    c.quadraticCurveTo(-s * 0.12, s * 0.8, -s * 0.1, s * 0.4);
    c.bezierCurveTo(-s * 0.25, s * 0.62, -s * 0.7, s * 0.75, -s * 0.85, s * 0.38);
    c.bezierCurveTo(-s, -s * 0.1, -s * 0.25, -s * 0.45, 0, -s);
  },
  // heart
  (c, s) => {
    c.moveTo(0, s);
    c.bezierCurveTo(-s * 0.3, s * 0.45, -s, s * 0.05, -s * 0.92, -s * 0.42);
    c.bezierCurveTo(-s * 0.82, -s * 0.95, -s * 0.2, -s * 0.95, 0, -s * 0.38);
    c.bezierCurveTo(s * 0.2, -s * 0.95, s * 0.82, -s * 0.95, s * 0.92, -s * 0.42);
    c.bezierCurveTo(s, s * 0.05, s * 0.3, s * 0.45, 0, s);
  },
  // club
  (c, s) => {
    for (const [x, y] of [[0, -0.5], [-0.5, 0.16], [0.5, 0.16]]) {
      c.moveTo((x + 0.44) * s, y * s);
      c.arc(x * s, y * s, s * 0.44, 0, Math.PI * 2);
    }
    c.moveTo(-s * 0.12, 0);
    c.quadraticCurveTo(-s * 0.08, s * 0.7, -s * 0.34, s);
    c.lineTo(s * 0.34, s);
    c.quadraticCurveTo(s * 0.08, s * 0.7, s * 0.12, 0);
  },
  // diamond
  (c, s) => {
    c.moveTo(0, -s);
    c.quadraticCurveTo(s * 0.28, -s * 0.4, s * 0.72, 0);
    c.quadraticCurveTo(s * 0.28, s * 0.4, 0, s);
    c.quadraticCurveTo(-s * 0.28, s * 0.4, -s * 0.72, 0);
    c.quadraticCurveTo(-s * 0.28, -s * 0.4, 0, -s);
  },
];

export interface Surfaces {
  felt: THREE.CanvasTexture;
  feltBump: THREE.DataTexture;
  leather: THREE.DataTexture;
  wood: THREE.CanvasTexture;
  /** a soft round shadow, and a soft round light */
  blob: THREE.CanvasTexture;
  dispose(): void;
}

/** `pattern`: how far the suits woven into the cloth stand out; 0 draws a grid instead. */
export function makeSurfaces(pattern: number): Surfaces {
  const rnd = dice(20261230);
  const N = 256;

  // --- cloth: threads in every direction, and the suits woven in, tone in tone
  const fibre = noise(N, 128, rnd);
  const cloud = noise(N, 8, rnd);
  const fc = document.createElement('canvas');
  fc.width = fc.height = N;
  const f = fc.getContext('2d', { willReadFrequently: true })!;
  f.fillStyle = `rgb(${Math.round(240 - pattern * 255)},${Math.round(240 - pattern * 255)},${Math.round(240 - pattern * 255)})`;
  f.fillRect(0, 0, N, N);
  if (pattern > 0) {
    f.fillStyle = 'rgb(244,244,244)';
    SUITS.forEach((draw, i) => {
      f.save();
      f.translate(N * (0.25 + 0.5 * (i % 2)), N * (0.25 + 0.5 * Math.floor(i / 2)));
      f.beginPath();
      draw(f, N * 0.1);
      f.fill();
      f.restore();
    });
  } else {
    f.strokeStyle = 'rgb(255,255,255)';
    f.lineWidth = 2;
    f.strokeRect(0, 0, N, N);
  }
  const img = f.getImageData(0, 0, N, N);
  for (let i = 0; i < N * N; i++) {
    const v = 1 + (fibre[i] - 0.5) * 0.13 + (cloud[i] - 0.5) * 0.05;
    for (let c = 0; c < 3; c++) img.data[i * 4 + c] = Math.min(255, img.data[i * 4 + c] * v);
  }
  f.putImageData(img, 0, 0);
  const felt = tile(new THREE.CanvasTexture(fc));
  felt.colorSpace = THREE.SRGBColorSpace;
  const feltBump = normals(fibre, N, 1.1);

  // --- leather: a field of pebbles, the creases between them are what is far from any middle
  const cells = 22;
  const mids = Array.from({ length: cells * cells }, () => [rnd(), rnd()]);
  const grain = new Float32Array(N * N);
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const gx = (x / N) * cells;
      const gy = (y / N) * cells;
      const cx = Math.floor(gx);
      const cy = Math.floor(gy);
      let a = 9;
      let b = 9;
      for (let j = -1; j <= 1; j++) {
        for (let i = -1; i <= 1; i++) {
          const m = mids[((cy + j + cells) % cells) * cells + ((cx + i + cells) % cells)];
          const d = Math.hypot(cx + i + m[0] - gx, cy + j + m[1] - gy);
          if (d < a) {
            b = a;
            a = d;
          } else if (d < b) b = d;
        }
      }
      grain[y * N + x] = Math.min(1, (b - a) * 2.4);
    }
  }
  const leather = normals(grain, N, 1.5);

  // --- wood: long lines that wander a little
  const wc = document.createElement('canvas');
  wc.width = 512;
  wc.height = 64;
  const w = wc.getContext('2d')!;
  w.fillStyle = 'rgb(205,205,205)';
  w.fillRect(0, 0, 512, 64);
  for (let i = 0; i < 70; i++) {
    const y = rnd() * 64;
    const dark = rnd() < 0.6;
    w.strokeStyle = dark ? `rgba(60,60,60,${0.05 + rnd() * 0.16})` : `rgba(255,255,255,${0.04 + rnd() * 0.12})`;
    w.lineWidth = 0.6 + rnd() * 1.8;
    w.beginPath();
    w.moveTo(0, y);
    for (let x = 0; x <= 512; x += 64) w.lineTo(x, y + Math.sin((x / 512) * Math.PI * 2) * (rnd() < 0.5 ? 1 : 2.4));
    w.stroke();
  }
  const wood = tile(new THREE.CanvasTexture(wc));
  wood.colorSpace = THREE.SRGBColorSpace;

  const bc = document.createElement('canvas');
  bc.width = bc.height = 128;
  const b = bc.getContext('2d')!;
  const g = b.createRadialGradient(64, 64, 0, 64, 64, 64);
  for (let i = 0; i <= 10; i++) {
    const t = i / 10;
    g.addColorStop(t, `rgba(255,255,255,${(1 - t * t) ** 2})`);
  }
  b.fillStyle = g;
  b.fillRect(0, 0, 128, 128);
  const blob = new THREE.CanvasTexture(bc);

  const all = [felt, feltBump, leather, wood, blob];
  return { felt, feltBump, leather, wood, blob, dispose: () => all.forEach((t) => t.dispose()) };
}
