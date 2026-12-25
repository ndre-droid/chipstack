import { countPrompt, findPrompt, judge, readFound, type FoundStack, type Look, type ScanChip, type ScanColor } from './chipScan.ts';
import type { Seen } from './chipOdds.ts';
import { cutStrip, loadPhoto, outlined, pixelsOf, shrink, stripPicture, stripSheet, STRIPS_PER_SHEET, toJpeg } from './chipStrip.ts';
import type { Look as Eye } from './eye.ts';
import { FOCAL, measure } from './seamEye.ts';

/**
 * What happens to one photo: who finds the stacks in it, and who looks again.
 *
 * In the app the phone does all of it by itself (lib/eye). The rest of this file is for
 * where Claude is asked instead: the two questions, and what the phone does around them.
 *
 * Who is asked is not decided here: `ask` is either the Claude API with the person's
 * own key (lib/claudeApi.ts) or Claude on the page that runs on their plan
 * (src/scan). Both get the same pictures and the same questions, so what one of them
 * gets right the other one does too. When to ask is decided in lib/scanSession.
 */
export type ScanErrorCode =
  | 'picture'   // the file cannot be opened
  | 'nostack'   // nothing that looks like a stack
  | 'offline'   // no connection
  | 'key'       // the key was refused
  | 'credit'    // no credit left, or a spend limit reached
  | 'limit'     // the plan's own usage limit
  | 'busy'      // too many questions, or Claude is overloaded
  | 'refused'   // the page or the account may not ask Claude
  | 'answer'    // the answer could not be read
  | 'eye'       // the phone's own eye would not start
  | 'stopped';

export class ScanError extends Error {
  code: ScanErrorCode;
  constructor(code: ScanErrorCode, message: string = code) {
    super(message);
    this.code = code;
  }
}

export type AskFn = (
  prompt: string,
  picture: Blob,
  how: { effort: 'medium' | 'high'; signal?: AbortSignal },
) => Promise<unknown>;

/** a photo, and how long the lens was if it is only a piece of what the camera saw */
export interface Photo {
  file: Blob;
  /** focal length in pixels of this file; unset for a whole photo */
  focal?: number;
}

export interface FoundPhoto {
  /** from left to right */
  stacks: { found: FoundStack; seen: Seen; rungs?: number[] }[];
  /** the photo with the stacks outlined */
  picture: string;
  /** one enlarged strip per stack, with a tick at every edge the phone has found */
  strips: string[];
}

/** seen from higher up than this, the top face gets in the way of counting */
const STEEP = 33;

/** let the screen draw a frame */
const breathe = () => new Promise<void>((done) => setTimeout(done, 0));

const opened = async (file: Blob) => {
  try {
    return await loadPhoto(file);
  } catch {
    throw new ScanError('picture');
  }
};
/** a 12-megapixel canvas is 48 MB; do not wait for the garbage collector with five of them */
const close = (c: HTMLCanvasElement) => { c.width = c.height = 0; };

/** What the phone's eye has to know about the chips. */
export const whichChips = (chips: ScanChip[]) => ({ colors: chips.map((c) => c.color), odds: chips.map((c) => c.odds ?? 1) });

/** The phone alone: it finds the stacks, names their colours and counts them. */
export async function seeStacks(photo: Photo, chips: ScanChip[], eye: Eye): Promise<FoundPhoto> {
  const picture = await opened(photo.file);
  try {
    const { stacks } = await eye(await createImageBitmap(picture), {
      ...whichChips(chips),
      focal: photo.focal ? photo.focal * picture.scale : FOCAL * Math.max(picture.width, picture.height),
    }).catch(() => { throw new ScanError('eye'); });
    if (!stacks.length) throw new ScanError('nostack');
    return { stacks, ...(await pictures(picture, stacks)) };
  } finally {
    close(picture);
  }
}

/** The photo with the stacks marked, and every stack enlarged: for whoever has to check. */
export async function pictures(picture: HTMLCanvasElement, stacks: { found: FoundStack; rungs?: number[] }[]) {
  const strips: string[] = [];
  for (const s of stacks) {
    strips.push(stripPicture(cutStrip(picture, s.found, 0), s.rungs));
    await breathe();
  }
  return { picture: outlined(picture, stacks.map((s) => s.found)), strips };
}

/** One question per photo: where are the stacks? Then the phone counts them itself. */
export async function findStacks(
  photo: Photo,
  colors: ScanColor[],
  ask: AskFn,
  { onFound, signal }: { onFound?: (stacks: number) => void; signal?: AbortSignal } = {},
): Promise<FoundPhoto> {
  const picture = await opened(photo.file);
  try {
    const found = readFound(
      await ask(findPrompt(colors), await toJpeg(shrink(picture, 1_150_000)), { effort: 'medium', signal }),
      colors,
    );
    if (!found.length) throw new ScanError('nostack');
    onFound?.(found.length);
    await breathe();
    const measured = await measure(
      pixelsOf(picture),
      found.map((f) => ({ top: f.top, bottom: f.bottom, width: f.width, guess: f.guess ?? undefined, runs: f.colors.length })),
      photo.focal ? photo.focal * picture.scale : FOCAL * Math.max(picture.width, picture.height),
      breathe,
    );
    if (signal?.aborted) throw new ScanError('stopped');
    return {
      stacks: found.map((f, i) => ({
        found: f,
        seen: {
          colors: f.colors,
          guess: f.guess,
          clear: f.clear,
          steep: measured[i].angle > STEEP,
          hidden: measured[i].counts[0]?.hidden ?? false,
          counts: measured[i].counts.map(({ n, p, runs }) => ({ n, p: Math.round(p * 1e4) / 1e4, runs })),
          looks: [],
        },
      })),
      ...(await pictures(picture, found.map((f, i) => ({ found: f, rungs: measured[i].counts[0]?.rungs })))),
    };
  } finally {
    close(picture);
  }
}

/** left and right of the middle, then the middle itself: three different pictures of one stack */
const SIDES = [-0.1, 0.1, 0];
export const MAX_LOOKS = SIDES.length;
export const PER_LOOK = STRIPS_PER_SHEET;

/**
 * A closer look at up to four stacks, wherever they stand: every one of them becomes a
 * strip on one sheet, and Claude counts seams along a ruler. `turn` is how many looks the
 * stack has had already, so that no look gets the same picture twice.
 */
export async function lookClosely(
  wanted: { photo: Photo; found: FoundStack; turn: number }[],
  colors: ScanColor[],
  ask: AskFn,
  signal?: AbortSignal,
): Promise<(Look | null)[]> {
  const group = wanted.slice(0, STRIPS_PER_SHEET);
  const strips = new Array<ReturnType<typeof cutStrip>>(group.length);
  for (const photo of new Set(group.map((w) => w.photo))) {
    const picture = await opened(photo.file);
    group.forEach((w, i) => {
      if (w.photo === photo) strips[i] = cutStrip(picture, w.found, SIDES[w.turn % SIDES.length]);
    });
    close(picture);
    await breathe();
  }
  const answer = await ask(countPrompt(strips.map((s) => s.chip), colors), await toJpeg(stripSheet(strips)), { effort: 'high', signal });
  const list = (answer as { strips?: unknown[] } | null)?.strips;
  if (!Array.isArray(list)) throw new ScanError('answer');
  const out: (Look | null)[] = group.map(() => null);
  for (const one of list) {
    const i = Number((one as { nr?: unknown })?.nr) - 1;
    if (i in out) out[i] = judge(one);
  }
  return out;
}
