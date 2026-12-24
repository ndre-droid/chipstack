import {
  agree, countPrompt, findPrompt, judge, readFound, settle,
  type Look, type ScanChip, type ScanStack,
} from './chipScan.ts';
import { cutStrip, loadPhoto, outlined, shrink, stripPicture, stripSheet, STRIPS_PER_SHEET, toJpeg, type Strip } from './chipStrip.ts';

/**
 * One photo, from the shutter to a number.
 *
 * Who is asked is not decided here: `ask` is either the Claude API with the person's
 * own key (lib/claudeApi.ts) or Claude on the page that runs on their plan
 * (src/scan). Both get the same pictures and the same questions, so what one of them
 * gets right the other one does too.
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

export type ScanStep = 'finding' | 'counting' | 'checking';

export interface ScanOutcome {
  /** from left to right */
  stacks: ScanStack[];
  /** the photo with the stacks outlined */
  picture: string;
  /** one enlarged strip per stack */
  strips: string[];
  ms: number;
}

/** left and right of the middle; the middle itself is kept for a tie */
const LEFT = -0.1;
const RIGHT = 0.1;

export async function countPhoto(
  file: Blob,
  chips: ScanChip[],
  ask: AskFn,
  { onStep, signal }: { onStep?: (step: ScanStep, stacks: number) => void; signal?: AbortSignal } = {},
): Promise<ScanOutcome> {
  const began = performance.now();
  const colors = chips.map((c) => c.color);
  let photo: HTMLCanvasElement;
  try {
    photo = await loadPhoto(file);
  } catch {
    throw new ScanError('picture');
  }
  try {
    onStep?.('finding', 0);
    const found = readFound(
      await ask(findPrompt(colors), await toJpeg(shrink(photo, 1_150_000)), { effort: 'medium', signal }),
      colors,
    );
    if (!found.length) throw new ScanError('nostack');
    onStep?.('counting', found.length);

    const shown: Strip[] = [];
    const lookAt = async (which: number[], offset: number) => {
      const out: (Look | null)[] = [];
      const groups: number[][] = [];
      for (let i = 0; i < which.length; i += STRIPS_PER_SHEET) groups.push(which.slice(i, i + STRIPS_PER_SHEET));
      for (const group of groups) {
        const strips = group.map((i) => cutStrip(photo, found[i], offset));
        if (offset === LEFT) group.forEach((i, k) => { shown[i] = strips[k]; });
        const answer = await ask(countPrompt(strips.map((s) => s.chip), colors), await toJpeg(stripSheet(strips)), { effort: 'high', signal });
        const list = (answer as { strips?: unknown[] } | null)?.strips;
        if (!Array.isArray(list)) throw new ScanError('answer');
        for (const one of list) {
          const at = group[Number((one as { nr?: unknown })?.nr) - 1];
          if (at !== undefined) out[at] = judge(one, found[at].color);
        }
      }
      return out;
    };
    const all = found.map((_, i) => i);
    const [a, b] = await Promise.all([lookAt(all, LEFT), lookAt(all, RIGHT)]);
    const open = all.filter((i) => !agree(a[i], b[i]));
    if (open.length) onStep?.('checking', open.length);
    const c = open.length ? await lookAt(open, 0) : [];

    return {
      // no look could be read: the stack is there, so it is asked for (0 chips), not dropped
      stacks: found.map((f, i) => settle(f, [a[i], b[i], c[i]])),
      picture: outlined(photo, found),
      strips: found.map((_, i) => (shown[i] ? stripPicture(shown[i]) : '')),
      ms: Math.round(performance.now() - began),
    };
  } finally {
    // a 12-megapixel canvas is 48 MB; do not wait for the garbage collector with five of them
    photo.width = photo.height = 0;
  }
}
