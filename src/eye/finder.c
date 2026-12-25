// The little network that finds chip stacks in a picture. No library, no memory of its own.
//   clang --target=wasm32 -O3 -msimd128 -nostdlib -Wl,--no-entry -Wl,--export-dynamic -Wl,-z,stack-size=65536 finder.c -o finder.wasm
// Every array is height x width x channels. Weights: docs/live-stacks/finder/export.py.
#ifdef __wasm__
void *memset(void *d, int c, unsigned long n) { unsigned char *p = d; while (n--) *p++ = c; return d; }
#endif
typedef float v4 __attribute__((vector_size(16), aligned(4)));
#define EXPORT __attribute__((visibility("default")))
static inline v4 splat(float x) { return (v4){x, x, x, x}; }
static inline v4 pos(v4 x) { v4 z = splat(0); return (v4)((__attribute__((vector_size(16))) int)x & (__attribute__((vector_size(16))) int)(x > z)); }
#define LD(p) (*(const v4 *)(p))
#define ST(p, v) (*(v4 *)(p) = (v))

/* 1x1: weights come in blocks of eight outputs, [block][in][8], then the biases */
static void point(const float *in, float *out, int n, int ci, int co, const float *w, int relu) {
  const float *bias = w + ci * co;
  for (int o = 0; o < co; o += 8) {
    const float *wb = w + o * ci;
    const v4 b0 = LD(bias + o), b1 = LD(bias + o + 4);
    int i = 0;
    for (; i + 3 <= n; i += 3) {
      const float *p = in + i * ci, *q = p + ci, *r = q + ci;
      v4 a0 = b0, a1 = b1, c0 = b0, c1 = b1, d0 = b0, d1 = b1;
      for (int k = 0; k < ci; k++) {
        const v4 w0 = LD(wb + 8 * k), w1 = LD(wb + 8 * k + 4), x = splat(p[k]), y = splat(q[k]), z = splat(r[k]);
        a0 += x * w0; a1 += x * w1; c0 += y * w0; c1 += y * w1; d0 += z * w0; d1 += z * w1;
      }
      if (relu) { a0 = pos(a0); a1 = pos(a1); c0 = pos(c0); c1 = pos(c1); d0 = pos(d0); d1 = pos(d1); }
      float *t = out + i * co + o;
      ST(t, a0); ST(t + 4, a1); ST(t + co, c0); ST(t + co + 4, c1); ST(t + 2 * co, d0); ST(t + 2 * co + 4, d1);
    }
    for (; i < n; i++) {
      const float *p = in + i * ci;
      v4 a0 = b0, a1 = b1;
      for (int k = 0; k < ci; k++) { const v4 x = splat(p[k]); a0 += x * LD(wb + 8 * k); a1 += x * LD(wb + 8 * k + 4); }
      if (relu) { a0 = pos(a0); a1 = pos(a1); }
      float *t = out + i * co + o;
      ST(t, a0); ST(t + 4, a1);
    }
  }
}
/* each channel by itself, k x k, then relu: weights [tap][channel], then the biases */
static void depth(const float *in, float *out, int h, int w, int c, int k, int st, const float *wt) {
  const int r = k / 2, H = (h + st - 1) / st, W = (w + st - 1) / st;
  const float *bias = wt + k * k * c;
  for (int y = 0; y < H; y++) for (int x = 0; x < W; x++) {
    const int cy = y * st, cx = x * st, y0 = cy < r ? r - cy : 0, y1 = cy + r >= h ? h - 1 - cy + r : k - 1, x0 = cx < r ? r - cx : 0, x1 = cx + r >= w ? w - 1 - cx + r : k - 1;
    float *o = out + (y * W + x) * c;
    for (int q = 0; q < c; q += 8) {
      v4 a = LD(bias + q), b = LD(bias + q + 4);
      for (int j = y0; j <= y1; j++) {
        const float *p = in + ((cy + j - r) * w + cx + x0 - r) * c + q, *g = wt + (j * k + x0) * c + q;
        for (int i = x0; i <= x1; i++, p += c, g += c) { a += LD(p) * LD(g); b += LD(p + 4) * LD(g + 4); }
      }
      ST(o + q, pos(a)); ST(o + q + 4, pos(b));
    }
  }
}
/* the first layer: 3 colours to c channels, 3 x 3, every second pixel */
static void stem(const float *in, float *out, int h, int w, int c, const float *wt) {
  const float *bias = wt + 27 * c;
  for (int y = 0; y < h / 2; y++) for (int x = 0; x < w / 2; x++) {
    float *o = out + (y * (w / 2) + x) * c;
    for (int q = 0; q < c; q += 8) {
      v4 a = LD(bias + q), b = LD(bias + q + 4);
      for (int j = 0; j < 3; j++) { const int Y = 2 * y + j - 1; if (Y < 0 || Y >= h) continue;
        for (int i = 0; i < 3; i++) { const int X = 2 * x + i - 1; if (X < 0 || X >= w) continue;
          const float *p = in + (Y * w + X) * 3, *g = wt + (j * 3 + i) * 3 * c + q;
          for (int k = 0; k < 3; k++, g += c) { const v4 v = splat(p[k]); a += v * LD(g); b += v * LD(g + 4); } } }
      ST(o + q, pos(a)); ST(o + q + 4, pos(b));
    }
  }
}
static void plus(float *a, const float *b, int n) { for (int i = 0; i < n; i += 4) ST(a + i, pos(LD(a + i) + LD(b + i))); }
/* twice as large (nearest) and added to what is there */
static void grow(const float *s, float *t, int h, int w, int c) {
  for (int y = 0; y < 2 * h; y++) for (int x = 0; x < 2 * w; x++) { const float *p = s + ((y / 2) * w + x / 2) * c; float *o = t + (y * 2 * w + x) * c; for (int q = 0; q < c; q += 4) ST(o + q, pos(LD(o + q) + LD(p + q))); }
}
enum { C0 = 16, C1 = 32, C2 = 64, C3 = 112, C4 = 160, U0 = 64, U1 = 64, U2 = 40, HD = 48, KH = 40, OUT = 32 /* 13 + 14, filled up */ };
static const float *W;
static const float *take(int n) { const float *p = W; W += n; return p; }
static void block(float *x, float *t, float *u, int h, int w, int c, int k) { depth(x, t, h, w, c, k, 1, take(k * k * c + c)); point(t, u, h * w, c, c, take(c * c + c), 0); plus(x, u, h * w * c); }
static void down(const float *x, float *t, float *o, int h, int w, int a, int b) { depth(x, t, h, w, a, 3, 2, take(9 * a + a)); point(t, o, h * w / 4, a, b, take(a * b + b), 1); }
/* natural logarithm, good to six digits: the C library is not here */
static float ln(float x) {
  union { float f; int i; } u = {x}; const int e = ((u.i >> 23) & 255) - 127; u.i = (u.i & 0x7fffff) | 0x3f800000;
  float m = u.f, k = e; if (m > 1.41421356f) { m *= .5f; k += 1; }
  const float s = (m - 1) / (m + 1), z = s * s; return k * .69314718f + 2 * s * (1 + z * (.33333333f + z * (.2f + z * (.14285714f + z * .11111111f))));
}
/* The colours have a branch of their own. Besides what the network has made of a cell it
   sees the cell itself and the picture as a whole, both as logarithms: another light is
   then only a shift. in: HD per cell, out: 14 of 16 per cell. */
static void colours(const float *cell, const float *rgb, float *t, float *u, float *o, int h, int w) {
  const int H = h / 4, W4 = w / 4, D = HD + 6; float all[3] = {0, 0, 0};
  for (int y = 0; y < H; y++) for (int x = 0; x < W4; x++) {
    float *q = t + (y * W4 + x) * D; const float *p = cell + (y * W4 + x) * HD; for (int i = 0; i < HD; i++) q[i] = p[i];
    for (int k = 0; k < 3; k++) { float s = 0; for (int j = 0; j < 4; j++) for (int i = 0; i < 4; i++) s += rgb[((4 * y + j) * w + 4 * x + i) * 3 + k]; all[k] += q[HD + k] = ln(s * .03125f + .53f); }
  }
  for (int i = 0; i < H * W4; i++) for (int k = 0; k < 3; k++) t[i * D + HD + 3 + k] = all[k] / (H * W4);
  point(t, u, H * W4, D, KH, take(D * KH + KH), 1); point(u, o, H * W4, KH, 16, take(KH * 16 + 16), 0);
}
/* h and w must be multiples of 32. Returns h/4 x w/4 x 32. `mem` has room for h*w*24 floats. */
EXPORT float *find(const float *weights, const float *rgb, int h, int w, float *mem) {
  W = weights; const int n = h * w; float *m = mem;
#define ROOM(k) (m += (k), m - (k))
  float *t = ROOM(n * 4), *u = ROOM(n * 4), *s = ROOM(n / 4 * C0), *a = ROOM(n / 16 * C1), *b = ROOM(n / 64 * C2), *c = ROOM(n / 256 * C3), *d = ROOM(n / 1024 * C4);
  stem(rgb, s, h, w, C0, take(27 * C0 + C0));
  down(s, t, a, h / 2, w / 2, C0, C1); for (int i = 0; i < 2; i++) block(a, t, u, h / 4, w / 4, C1, 3);
  down(a, t, b, h / 4, w / 4, C1, C2); for (int i = 0; i < 3; i++) block(b, t, u, h / 8, w / 8, C2, i ? 5 : 3);
  down(b, t, c, h / 8, w / 8, C2, C3); for (int i = 0; i < 4; i++) block(c, t, u, h / 16, w / 16, C3, 5);
  down(c, t, d, h / 16, w / 16, C3, C4); for (int i = 0; i < 3; i++) block(d, t, u, h / 32, w / 32, C4, 5);
  { const int k = n / 1024; for (int q = 0; q < C4; q++) t[q] = 0; for (int i = 0; i < k; i++) for (int q = 0; q < C4; q++) t[q] += d[i * C4 + q]; for (int q = 0; q < C4; q++) t[q] /= k; point(t, u, 1, C4, C4, take(C4 * C4 + C4), 0); for (int i = 0; i < k; i++) plus(d + i * C4, u, C4); }
  float *c2 = ROOM(n / 256 * U0), *b2 = ROOM(n / 64 * U1), *a2 = ROOM(n / 16 * U2), *o = ROOM(n / 16 * OUT);
  point(d, t, n / 1024, C4, U0, take(C4 * U0 + U0), 0); point(c, c2, n / 256, C3, U0, take(C3 * U0 + U0), 0); grow(t, c2, h / 32, w / 32, U0); block(c2, t, u, h / 16, w / 16, U0, 5);
  point(c2, t, n / 256, U0, U1, take(U0 * U1 + U1), 0); point(b, b2, n / 64, C2, U1, take(C2 * U1 + U1), 0); grow(t, b2, h / 16, w / 16, U1); block(b2, t, u, h / 8, w / 8, U1, 5);
  point(b2, t, n / 64, U1, U2, take(U1 * U2 + U2), 0); point(a, a2, n / 16, C1, U2, take(C1 * U2 + U2), 0); grow(t, a2, h / 8, w / 8, U2); block(a2, t, u, h / 4, w / 4, U2, 5);
  float *z = ROOM(n / 16 * HD); point(a2, z, n / 16, U2, HD, take(U2 * HD + HD), 1); point(z, t, n / 16, HD, 16, take(HD * 16 + 16), 0);
  for (int i = 0; i < n / 16; i++) for (int k = 0; k < 13; k++) o[i * OUT + k] = t[i * 16 + k];
  colours(z, rgb, t, u, a2, h, w);
  for (int i = 0; i < n / 16; i++) for (int k = 0; k < 14; k++) o[i * OUT + 13 + k] = a2[i * 16 + k];
  return o;
}
EXPORT int weight_count(void) { W = 0; return 0; }
