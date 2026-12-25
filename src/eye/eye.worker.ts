/// <reference lib="webworker" />
import { lookAt, type Frame } from '../lib/phoneEye.ts';
import { loadFinder, type Finder } from '../lib/stackFinder.ts';
import type { Answer, Question } from '../lib/eye.ts';

/**
 * The phone's eye, in a thread of its own: pictures come in, stacks go out. The screen
 * stays smooth however long a look takes.
 */

let finder: Finder | null = null;

/* Every look needs a few pieces of the camera's picture, scaled down, as numbers. There are
   two ways to get them: let the graphics chip scale and read back the small result, or take
   the whole picture into main memory and scale it there. Which one is faster depends on the
   phone (the camera's picture already lies on the graphics chip on one and not on the
   other), so the first few looks try both, and the faster one stays. */
interface Way {
  sheet: OffscreenCanvas;
  pen: OffscreenCanvasRenderingContext2D;
  looks: number;
  ms: number;
}
const way = (inMemory: boolean): Way => {
  const sheet = new OffscreenCanvas(32, 32);
  return { sheet, pen: sheet.getContext('2d', { willReadFrequently: inMemory })!, looks: 0, ms: 0 };
};
let memory: Way | null = null;
let chip: Way | null = null;
/** looks at the start that are only there to warm up, and looks that are timed */
const WARM = 1;
const TIMED = 3;
const speed = (w: Way) => w.ms / Math.max(1, w.looks - WARM);
function chosen(): Way {
  memory ??= way(true);
  chip ??= way(false);
  if (memory.looks < WARM + TIMED) return memory;
  if (chip.looks < WARM + TIMED) return chip;
  return speed(chip) < 0.8 * speed(memory) ? chip : memory;
}

function piece({ sheet, pen }: Way, picture: ImageBitmap, x: number, y: number, w: number, h: number, toW: number, toH: number) {
  if (sheet.width < toW || sheet.height < toH) {
    sheet.width = Math.max(sheet.width, toW);
    sheet.height = Math.max(sheet.height, toH);
  }
  pen.imageSmoothingEnabled = true;
  // much smaller: step by step, so that no chip edge falls between two pixels
  pen.imageSmoothingQuality = w > toW * 1.5 ? 'high' : 'medium';
  pen.drawImage(picture, x, y, w, h, 0, 0, toW, toH);
  return pen.getImageData(0, 0, toW, toH);
}
/** Not every graphics driver can be trusted with this: both ways have to show the same. */
function agree(picture: ImageBitmap): boolean {
  const [a, b] = [memory!, chip!].map((w) => piece(w, picture, 0, 0, picture.width, picture.height, 64, 64).data);
  let off = 0;
  for (let i = 0; i < a.length; i++) off += Math.abs(a[i] - b[i]);
  return off / a.length < 10;
}

function frameOf(picture: ImageBitmap): { frame: Frame; done: () => void } {
  let use = chosen();
  if (use === chip && use.looks === 0 && !agree(picture)) {
    use.looks = WARM + TIMED;
    use.ms = Infinity;
    use = memory!;
  }
  let ms = 0;
  return {
    frame: {
      width: picture.width,
      height: picture.height,
      grab(...where) {
        const from = performance.now();
        const got = piece(use, picture, ...where);
        ms += performance.now() - from;
        return got;
      },
    },
    done() {
      if (use.looks >= WARM && use.looks < WARM + TIMED) use.ms += ms;
      use.looks++;
    },
  };
}

const answer = (a: Answer) => (self as unknown as DedicatedWorkerGlobalScope).postMessage(a);

self.onmessage = async ({ data }: MessageEvent<Question>) => {
  const { id, files, picture, colors, odds, focal, angle } = data;
  try {
    if (files) finder = await loadFinder(...files);
    if (!picture) {
      answer({ id });
      return;
    }
    if (!finder) throw new Error('no network yet');
    const from = performance.now();
    const { frame, done } = frameOf(picture);
    const taken = await lookAt(frame, finder, { colors, odds, focal, angle });
    done();
    answer({ id, taken, ms: performance.now() - from });
  } catch (e) {
    answer({ id, error: e instanceof Error ? e.message : String(e) });
  } finally {
    picture?.close();
  }
};
