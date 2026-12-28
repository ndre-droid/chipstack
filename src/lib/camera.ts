/**
 * The camera inside a page: open it, let go of it. Callers have to have another way when it
 * says no.
 */
export interface Camera {
  video: HTMLVideoElement;
  track: MediaStreamTrack;
  torch: boolean;
  stop: () => void;
}

export const hasCamera = () => typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia;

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
  const stream = await openMain();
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
