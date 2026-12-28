import { rungsOf, type FoundStack, type ScanChip } from './chipScan.ts';
import type { Seen } from './chipOdds.ts';
import { cutStrip, loadPhoto, outlined, stripPicture } from './chipStrip.ts';
import type { Look as Eye } from './eye.ts';
import { FOCAL } from './seamEye.ts';

/**
 * What happens to one photo that was taken with the phone's own camera app or comes out of
 * the gallery: the phone's eye looks at it once (lib/eye), and the stacks are cut out for
 * whoever wants to check them. The live camera (components/LiveView) uses the second half.
 */
export type ScanErrorCode =
  | 'picture'   // the file cannot be opened
  | 'nostack'   // nothing that looks like a stack
  | 'eye';      // the phone's own eye would not start

export class ScanError extends Error {
  code: ScanErrorCode;
  constructor(code: ScanErrorCode, message: string = code) {
    super(message);
    this.code = code;
  }
}

/** a photo, and how long the lens was if it is only a piece of what the camera saw */
export interface Photo {
  file: Blob;
  /** focal length in pixels of this file; unset for a whole photo */
  focal?: number;
}

/** one stack of a picture: where it stands, what was seen of it, the edges of its chips for every number it could be */
export interface FoundPile {
  found: FoundStack;
  seen: Seen;
  rungs: number[][];
}
/** what somebody who wants to check a count gets to see */
export interface Pictures {
  /** the photo with the stacks outlined */
  picture: string;
  /** one enlarged strip per stack, every chip marked with the colour it was taken for */
  strips: string[];
}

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
export const whichChips = (chips: ScanChip[]) => ({ colors: chips.map((c) => c.color) });

/** The phone alone: it finds the stacks and counts them. `draw` makes the pictures, once it is
    known which chips they are; it has to be called, the photo is kept open for it. */
export async function seeStacks(photo: Photo, chips: ScanChip[], eye: Eye): Promise<{ stacks: FoundPile[]; draw: (colours: string[][]) => Promise<Pictures> }> {
  const picture = await opened(photo.file);
  try {
    const { stacks } = await eye(await createImageBitmap(picture), {
      ...whichChips(chips),
      focal: photo.focal ? photo.focal * picture.scale : FOCAL * Math.max(picture.width, picture.height),
    }).catch(() => { throw new ScanError('eye'); });
    if (!stacks.length) throw new ScanError('nostack');
    return { stacks, draw: (colours) => pictures(picture, stacks, colours).finally(() => close(picture)) };
  } catch (e) {
    close(picture);
    throw e;
  }
}

/** The photo with the stacks marked, and every stack enlarged: for whoever has to check. */
export async function pictures(picture: HTMLCanvasElement, stacks: { found: FoundStack; rungs: number[][] }[], colours: string[][]): Promise<Pictures> {
  const strips: string[] = [];
  for (const [i, s] of stacks.entries()) {
    strips.push(stripPicture(cutStrip(picture, s.found), rungsOf(s.rungs, colours[i]?.length ?? 0), colours[i]));
    await breathe();
  }
  return { picture: outlined(picture, stacks.map((s) => s.found)), strips };
}
