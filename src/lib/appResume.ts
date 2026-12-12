/**
 * "The phone is back in the hand" — one callback, however Android says it.
 *
 * Inside the installed app the WebView's `visibilitychange` is not reliable: the
 * activity can be paused and resumed without the page ever being told, which is
 * how the TV link went quiet after a trip to WhatsApp and only came back on the
 * next change. So every signal counts — the page's own (visibility, focus,
 * pageshow, Page Lifecycle `resume`) and Capacitor's native `appStateChange` /
 * `resume` — and they are folded into ONE call per return, with how long the app
 * was away, so a caller can do the expensive things only after a real absence.
 */
type ResumeCb = (awayMs: number) => void;

const listeners = new Set<ResumeCb>();
let hiddenAt: number | null = null;
let lastFire = 0;
let wired = false;

function goneAway() {
  if (hiddenAt === null) hiddenAt = Date.now();
}

function cameBack() {
  if (typeof document !== 'undefined' && document.hidden) return;
  const now = Date.now();
  const away = hiddenAt === null ? 0 : now - hiddenAt;
  hiddenAt = null;
  // several signals arrive for one return; the first carries the away time
  if (now - lastFire < 1500 && away === 0) return;
  lastFire = now;
  for (const l of [...listeners]) {
    try {
      l(away);
    } catch {
      /* one listener failing must not keep the others from reconnecting */
    }
  }
}

function wire() {
  if (wired || typeof window === 'undefined') return;
  wired = true;
  document.addEventListener('visibilitychange', () => (document.hidden ? goneAway() : cameBack()));
  window.addEventListener('pagehide', goneAway);
  window.addEventListener('blur', goneAway);
  window.addEventListener('freeze', goneAway);
  window.addEventListener('focus', cameBack);
  window.addEventListener('pageshow', cameBack);
  window.addEventListener('resume', cameBack);
  window.addEventListener('online', cameBack);
  void (async () => {
    try {
      const { Capacitor } = await import('@capacitor/core');
      if (!Capacitor.isNativePlatform?.()) return;
      const { App } = await import('@capacitor/app');
      await App.addListener('appStateChange', ({ isActive }) => (isActive ? cameBack() : goneAway()));
      await App.addListener('pause', goneAway);
      await App.addListener('resume', cameBack);
    } catch {
      /* plain browser — the page events above are all there is */
    }
  })();
}

/** Subscribe; returns the unsubscribe. */
export function onAppResume(cb: ResumeCb): () => void {
  wire();
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}
