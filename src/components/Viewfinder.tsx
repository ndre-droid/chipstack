import { useEffect, useRef, useState } from 'react';
import { IconClose } from './Icons';
import { useBackHandler } from '../lib/backHandler';
import { openCamera, setTorch, snapshot, type Camera } from '../lib/camera';
import type { Photo } from '../lib/scanRun';

export interface Sitter {
  id: string;
  name: string;
  emoji?: string;
}

/**
 * One tap per player.
 *
 * The phone's own camera app is a detour: open, shoot, "OK", back, next name, five times
 * over. Here the picture stays on, the name of whose stacks are wanted stands above it,
 * and every press of the button is one player done. The photos are counted while the
 * next one is being taken.
 */
export default function Viewfinder({
  t, sitters, onShot, onClose, onNone,
}: {
  t: (key: string, vars?: Record<string, string | number>) => string;
  /** whose stacks are wanted, in the order they are asked for */
  sitters: Sitter[];
  onShot: (id: string, photo: Photo) => void;
  onClose: () => void;
  /** no camera for a page here: take the photos some other way. `atOnce`: nobody was asked
      anything, so the tap that opened this is still good for opening something else. */
  onNone: (atOnce: boolean) => void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const camera = useRef<Camera | null>(null);
  const [ready, setReady] = useState(false);
  const [torch, setTorchOn] = useState<boolean | null>(null);
  /** a photo is being taken: hold still */
  const [busy, setBusy] = useState(false);
  const [flash, setFlash] = useState(0);
  // the list as it was when the camera opened; the ones done drop off its front
  const [queue, setQueue] = useState(sitters);
  const [all] = useState(sitters.length);
  const none = useRef(onNone);
  none.current = onNone;
  useBackHandler(true, onClose);

  useEffect(() => {
    let live = true;
    const asked = performance.now();
    openCamera(video.current!)
      .then((c) => {
        if (!live) {
          c.stop();
          return;
        }
        camera.current = c;
        setTorchOn(c.torch ? false : null);
        setReady(true);
      })
      .catch(() => { if (live) none.current(performance.now() - asked < 600); });
    return () => {
      live = false;
      camera.current?.stop();
      camera.current = null;
    };
  }, []);

  const now = queue[0];
  const next = () => {
    const rest = queue.slice(1);
    if (rest.length) setQueue(rest);
    else onClose();
  };
  const shoot = async () => {
    if (!camera.current || !now || busy) return;
    setBusy(true);
    try {
      const f = frame.current!.getBoundingClientRect();
      const photo = await snapshot(camera.current, { x: f.x, y: f.y, w: f.width, h: f.height });
      setFlash((n) => n + 1);
      navigator.vibrate?.(18);
      onShot(now.id, photo);
      setBusy(false);
      next();
    } catch {
      setBusy(false);
      none.current(false);
    }
  };

  return (
    <div className="vf" role="dialog" aria-modal="true" aria-label={t('scan.camTitle')}>
      <video ref={video} className="vf-picture" playsInline muted autoPlay />
      {flash > 0 && <i key={flash} className="vf-flash" aria-hidden />}
      <div ref={frame} className="vf-frame" aria-hidden><i /><i /><i /><i /></div>

      <div className="vf-top">
        <div className="vf-who" key={now?.id} aria-live="polite">
          <small>{t('scan.camOf', { i: all - queue.length + 1, n: all })}</small>
          <b>{now?.emoji && <span className="vf-emoji">{now.emoji}</span>}{now?.name}</b>
        </div>
        <button className="vf-x" onClick={onClose} aria-label={t('count.close')}><IconClose size={24} /></button>
      </div>

      <div className="vf-bottom">
        <p>{busy ? t('scan.camStill') : ready ? t('scan.camTip') : t('scan.camWait')}</p>
        <div className="vf-keys">
          <button className="vf-key" onClick={next} disabled={busy}>{t('scan.camSkip')}</button>
          <button className={`vf-shoot ${busy ? 'is-busy' : ''}`} onClick={() => void shoot()} disabled={!ready || busy}
            aria-label={t('scan.snap', { name: now?.name ?? '' })} />
          {torch === null ? <span className="vf-key" /> : (
            <button className={`vf-key ${torch ? 'is-on' : ''}`} aria-pressed={torch}
              onClick={() => { const on = !torch; setTorchOn(on); void setTorch(camera.current, on); }}>
              {t('scan.camTorch')}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
