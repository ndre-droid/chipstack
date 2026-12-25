/// <reference types="vite/client" />
import binary from '../eye/finder.bin?url';
import engine from '../eye/finder.wasm?url';
import type { ScanColor } from './chipScan.ts';
import type { Taken } from './phoneEye.ts';

/**
 * The way to the phone's own eye (src/eye/eye.worker.ts) from the screen.
 *
 * One worker, started the first time somebody opens the camera and kept until the app is
 * closed: getting the network ready takes a moment, looking does not.
 */
export interface Question {
  id: number;
  /** the engine and the network, once at the start */
  files?: [ArrayBuffer, ArrayBuffer];
  /** null: only get ready */
  picture: ImageBitmap | null;
  colors: ScanColor[];
  /** how likely each of them is to be there */
  odds?: number[];
  /** in pixels of the picture */
  focal: number;
  angle?: number;
}
export interface Answer {
  id: number;
  taken?: Taken;
  ms?: number;
  error?: string;
}
export type Look = (picture: ImageBitmap, how: Pick<Question, 'colors' | 'odds' | 'focal' | 'angle'>) => Promise<Taken & { ms: number }>;

let worker: Worker | null = null;
let last = 0;
const waiting = new Map<number, { done: (a: Answer) => void; fail: (e: Error) => void }>();

/** can this device do it at all? (every Android WebView since 2021 can) */
export const canLook = () =>
  typeof Worker !== 'undefined' && typeof OffscreenCanvas !== 'undefined' && typeof WebAssembly !== 'undefined' && typeof createImageBitmap !== 'undefined'
  // the network uses vector instructions; this is the smallest program that needs them
  && WebAssembly.validate(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11]));

function start(): Worker {
  if (worker) return worker;
  worker = new Worker(new URL('../eye/eye.worker.ts', import.meta.url), { type: 'module' });
  worker.onmessage = ({ data }: MessageEvent<Answer>) => {
    const w = waiting.get(data.id);
    waiting.delete(data.id);
    if (data.error) w?.fail(new Error(data.error));
    else w?.done(data);
  };
  worker.onerror = (e) => {
    // it did not even start: nobody will answer
    for (const w of waiting.values()) w.fail(new Error(e.message || 'worker'));
    waiting.clear();
    worker?.terminate();
    worker = null;
    awake = null;
  };
  return worker;
}
const ask = (q: Omit<Question, 'id'>) =>
  new Promise<Answer>((done, fail) => {
    const id = ++last;
    waiting.set(id, { done, fail });
    start().postMessage({ ...q, id } satisfies Question, q.picture ? [q.picture] : (q.files ?? []));
  });

/* The page fetches the network and hands it over, instead of the worker fetching it. In the
   app every file comes from the app itself, through the page's own requests; what a worker
   asks for takes another way, and that is one thing less that can go wrong on a phone. */
const get = async (url: string) => {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  return r.arrayBuffer();
};
let awake: Promise<void> | null = null;
/** Load the network, so that the first look is not a slow one. */
export const wakeEye = (): Promise<void> =>
  (awake ??= Promise.all([get(engine), get(binary)])
    .then((files) => ask({ files, picture: null, colors: [], focal: 1 }))
    .then(() => undefined)
    .catch((e: unknown) => {
      awake = null; // "Try again" has to mean something
      throw e;
    }));

export const look: Look = async (picture, { colors, odds, focal, angle }) => {
  await wakeEye();
  const a = await ask({ picture, colors, odds, focal, angle });
  return { ...a.taken!, ms: a.ms ?? 0 };
};

/** How the last looks went on this device. It stands under the list in small print: one
    screenshot of it says more than "it does not work on my phone". */
export interface EyeStats {
  /** the camera's picture */
  w: number;
  h: number;
  /** milliseconds a look takes */
  ms: number;
  /** how many pixels high a chip is */
  chip: number;
  angle: number;
}
let stats: EyeStats | null = null;
export const eyeStats = () => stats;
export function noteLook(s: EyeStats) {
  stats = stats ? { ...s, ms: stats.ms * 0.8 + s.ms * 0.2 } : s;
}
