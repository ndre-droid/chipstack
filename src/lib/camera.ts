import type { Photo } from './scanRun.ts';
import { FOCAL } from './seamEye.ts';

/**
 * The camera inside a page: open it, take one good photo, let go of it.
 *
 * In the app and in a browser; not in the viewer of the Claude app, which hands a page no
 * camera. Callers have to have another way when it says no.
 */
export interface Camera {
  video: HTMLVideoElement;
  track: MediaStreamTrack;
  torch: boolean;
  stop: () => void;
}

export const hasCamera = () => typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia;
/** remembered for this visit: asking again after a no would only cost a tap every time */
let refused = false;
export const cameraWorthTrying = () => !refused && hasCamera();

const SIZE = { width: { ideal: 3840 }, height: { ideal: 2160 } };
const ask = (video: MediaTrackConstraints) => navigator.mediaDevices.getUserMedia({ audio: false, video: { ...video, ...SIZE } });
const LENS = 'chipstack.camera';

/**
 * A phone has several cameras on its back, and the one a page is given is not always the
 * main one: through the wide-angle lens a chip is half as high and the edges are bent.
 * Android numbers them, and the main one is number 0 (the label says "camera2 0, facing
 * back"). So look which one it was, and change over once if need be; the next time the
 * right one is asked for at once.
 */
async function openMain(): Promise<MediaStream> {
  let known: string | null = null;
  try {
    known = localStorage.getItem(LENS);
  } catch {
    /* it will be looked up again */
  }
  if (known) {
    try {
      return await ask({ deviceId: { exact: known } });
    } catch (e) {
      if ((e as Error).name === 'NotAllowedError') throw e;
      /* it goes by another name now */
    }
  }
  const first = await ask({ facingMode: { ideal: 'environment' } });
  const track = first.getVideoTracks()[0];
  const all = await navigator.mediaDevices.enumerateDevices().catch(() => []);
  const main = all.find((d) => d.kind === 'videoinput' && /\b0, facing back/i.test(d.label));
  if (!main?.deviceId || main.label === track.label) return first;
  // two cameras at once is more than most phones can do
  for (const t of first.getTracks()) t.stop();
  try {
    const stream = await ask({ deviceId: { exact: main.deviceId } });
    try {
      localStorage.setItem(LENS, main.deviceId);
    } catch {
      /* it will be looked up again */
    }
    return stream;
  } catch {
    return ask({ facingMode: { ideal: 'environment' } });
  }
}

export async function openCamera(video: HTMLVideoElement): Promise<Camera> {
  let stream: MediaStream;
  try {
    stream = await openMain();
  } catch (e) {
    refused = true;
    throw e;
  }
  const track = stream.getVideoTracks()[0];
  const stop = () => {
    for (const t of stream.getTracks()) t.stop();
    video.srcObject = null;
  };
  try {
    video.srcObject = stream;
    await video.play();
    const can = (track.getCapabilities?.() ?? {}) as { focusMode?: string[]; torch?: boolean };
    if (can.focusMode?.includes('continuous')) {
      await track.applyConstraints({ advanced: [{ focusMode: 'continuous' } as MediaTrackConstraintSet] }).catch(() => {});
    }
    return { video, track, torch: !!can.torch, stop };
  } catch (e) {
    stop();
    throw e;
  }
}

export async function setTorch(camera: Camera | null, on: boolean) {
  await camera?.track.applyConstraints({ advanced: [{ torch: on } as MediaTrackConstraintSet] }).catch(() => {});
}

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}
/**
 * The frame on the screen, in pixels of the picture behind it (which fills the screen and
 * loses its edges doing so), with `room` around it for stacks that are not quite inside.
 */
export function behindFrame(picture: { w: number; h: number }, screen: Box, frame: Box, room: number): Box {
  const k = Math.max(screen.w / picture.w, screen.h / picture.h);
  const left = screen.x + (screen.w - picture.w * k) / 2;
  const top = screen.y + (screen.h - picture.h * k) / 2;
  const x0 = Math.max(0, (frame.x - room * frame.w - left) / k);
  const y0 = Math.max(0, (frame.y - room * frame.h - top) / k);
  const x1 = Math.min(picture.w, (frame.x + (1 + room) * frame.w - left) / k);
  const y1 = Math.min(picture.h, (frame.y + (1 + room) * frame.h - top) / k);
  return { x: Math.round(x0), y: Math.round(y0), w: Math.round(x1 - x0), h: Math.round(y1 - y0) };
}
/** The same place in the camera's own still picture, which sees as far along its long side
    as the video does and further across. */
export function inStill(box: Box, video: { w: number; h: number }, still: { w: number; h: number }): Box {
  const k = Math.max(still.w, still.h) / Math.max(video.w, video.h);
  const x0 = Math.max(0, still.w / 2 + (box.x - video.w / 2) * k);
  const y0 = Math.max(0, still.h / 2 + (box.y - video.h / 2) * k);
  const x1 = Math.min(still.w, still.w / 2 + (box.x + box.w - video.w / 2) * k);
  const y1 = Math.min(still.h, still.h / 2 + (box.y + box.h - video.h / 2) * k);
  return { x: Math.round(x0), y: Math.round(y0), w: Math.round(x1 - x0), h: Math.round(y1 - y0) };
}

const pause = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));
const within = <T>(ms: number, p: Promise<T>) =>
  Promise.race([p, pause(ms).then(() => Promise.reject(new Error('too slow')))]) as Promise<T>;

function piece(source: CanvasImageSource, b: Box): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = b.w;
  c.height = b.h;
  c.getContext('2d')!.drawImage(source, b.x, b.y, b.w, b.h, 0, 0, b.w, b.h);
  return c;
}
const jpeg = (c: HTMLCanvasElement) =>
  new Promise<Blob>((done, fail) => c.toBlob((b) => (b ? done(b) : fail(new Error('no picture'))), 'image/jpeg', 0.95));

/**
 * One photo of what is in the frame, as good as this camera gives it.
 *
 * Only the frame is kept: what lies around it would take up most of the picture Claude is
 * shown, and the stacks would be half as large on it. A video frame of 4K shows a chip edge
 * twenty pixels high, which is plenty, and it is there at once: five frames in a third of a
 * second, the sharpest one is kept, so a hand that moved for a moment does not matter.
 * Where the video is smaller than that, the camera's own still picture is worth the second
 * it takes.
 */
export async function snapshot({ video, track }: Camera, frame: Box): Promise<Photo> {
  const size = { w: video.videoWidth, h: video.videoHeight };
  const r = video.getBoundingClientRect();
  const screen = { x: r.x, y: r.y, w: r.width, h: r.height };
  const Still = (globalThis as unknown as { ImageCapture?: new (t: MediaStreamTrack) => { takePhoto: () => Promise<Blob> } }).ImageCapture;
  if (Math.min(size.w, size.h) < 1400 && Still) {
    try {
      const photo = await within(5000, new Still(track).takePhoto());
      const still = await createImageBitmap(photo, { imageOrientation: 'from-image' });
      const whole = { w: still.width, h: still.height };
      // a still that is no larger than the video, or lies the other way round, has nothing to offer
      if (Math.max(whole.w, whole.h) > 1.3 * Math.max(size.w, size.h) && whole.w > whole.h === size.w > size.h) {
        const c = piece(still, inStill(behindFrame(size, screen, frame, 0.25), size, whole));
        still.close?.();
        return { file: await jpeg(c), focal: FOCAL * Math.max(whole.w, whole.h) };
      }
      still.close?.();
    } catch {
      /* some phones offer it and then fail: a frame will do */
    }
  }
  const box = behindFrame(size, screen, frame, 0.1);
  let best: HTMLCanvasElement | null = null;
  let most = -1;
  for (let i = 0; i < 5; i++) {
    if (i) await pause(70);
    const c = piece(video, box);
    const s = sharpness(c);
    if (s > most) {
      most = s;
      if (best) best.width = 0;
      best = c;
    } else c.width = 0;
  }
  return { file: await jpeg(best!), focal: FOCAL * Math.max(size.w, size.h) };
}

/** How much fine detail there is in the middle of a picture; only good for comparing. */
export function sharpness(photo: HTMLCanvasElement): number {
  // the middle at full size, not a small copy of everything: shrinking hides the blur
  const w = Math.min(900, photo.width);
  const h = Math.min(500, photo.height);
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(photo, (photo.width - w) / 2, (photo.height - h) / 2, w, h, 0, 0, w, h);
  const d = g.getImageData(0, 0, w, h).data;
  let sum = 0;
  for (let y = 2; y < h - 2; y += 2) {
    for (let x = 2; x < w - 2; x += 2) {
      const p = (y * w + x) * 4 + 1; // green is most of the light
      const lap = 4 * d[p] - d[p - 8] - d[p + 8] - d[p - 8 * w] - d[p + 8 * w];
      sum += lap * lap;
    }
  }
  return sum;
}
