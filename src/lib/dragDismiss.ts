/**
 * Pull a sheet down to close it.
 *
 * One listener for the whole app instead of one per dialog: a drag that starts
 * on a sheet's head (its handle, title bar or header row) moves the sheet with
 * the finger; let go far enough — or flick it — and the sheet slides away and
 * closes through its own close control, so every dialog keeps its own close
 * logic (unsaved checks, back-button handling). Short of that it springs back.
 *
 * The chip ruler is left alone: it is an instrument, dragging on it measures.
 */
const HEAD = '.sheet-handle, .sheet-title, .cr-head, .cr-title';
const SHEET = '.sheet, .cr-sheet';
const SKIP = '.ruler-sheet';
const CLOSE_PX = 110;
const FLICK = 0.75; // px per ms

export function installDragDismiss(): () => void {
  let sheet: HTMLElement | null = null;
  let startY = 0;
  let lastY = 0;
  let lastT = 0;
  let v = 0;
  let id = -1;

  const reduced = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

  const down = (e: PointerEvent) => {
    const t = e.target as HTMLElement | null;
    if (!t || e.button !== 0) return;
    if (!t.closest(HEAD) || t.closest('button, input, select, textarea, a')) return;
    const s = t.closest(SHEET) as HTMLElement | null;
    if (!s || s.matches(SKIP)) return;
    sheet = s;
    startY = lastY = e.clientY;
    lastT = performance.now();
    v = 0;
    id = e.pointerId;
    s.style.transition = 'none';
  };

  const move = (e: PointerEvent) => {
    if (!sheet || e.pointerId !== id) return;
    const dy = Math.max(0, e.clientY - startY);
    const now = performance.now();
    v = (e.clientY - lastY) / Math.max(1, now - lastT);
    lastY = e.clientY;
    lastT = now;
    sheet.style.transform = `translateY(${dy}px)`;
  };

  const up = (e: PointerEvent) => {
    if (!sheet || e.pointerId !== id) return;
    const s = sheet;
    sheet = null;
    const dy = Math.max(0, e.clientY - startY);
    const close = dy > CLOSE_PX || (dy > 24 && v > FLICK);
    s.style.transition = reduced()
      ? 'none'
      : close
        ? 'transform var(--motion-base) var(--motion-ease-exit)'
        : 'transform var(--motion-slow) var(--motion-ease-bounce)';
    if (!close) {
      s.style.transform = '';
      return;
    }
    s.style.transform = 'translateY(110%)';
    const finish = () => {
      const x = s.querySelector('.cr-x, .cf-close, .sheet-close') as HTMLElement | null;
      if (x) x.click();
      else if (s.parentElement?.classList.contains('sheet-overlay')) s.parentElement.click();
      // still on screen (a dialog that refused to close)? put it back
      requestAnimationFrame(() => {
        if (s.isConnected) {
          s.style.transition = 'transform var(--motion-slow) var(--motion-ease-bounce)';
          s.style.transform = '';
        }
      });
    };
    if (reduced()) finish();
    else window.setTimeout(finish, 180);
  };

  document.addEventListener('pointerdown', down, true);
  document.addEventListener('pointermove', move, true);
  document.addEventListener('pointerup', up, true);
  document.addEventListener('pointercancel', up, true);
  return () => {
    document.removeEventListener('pointerdown', down, true);
    document.removeEventListener('pointermove', move, true);
    document.removeEventListener('pointerup', up, true);
    document.removeEventListener('pointercancel', up, true);
  };
}
