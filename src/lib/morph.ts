import { flushSync } from 'react-dom';

/**
 * One shape turning into another, the way an island grows out of the top of a
 * phone: the View Transitions API snapshots the element named `name` before and
 * after the state change and morphs between the two boxes.
 *
 * - `from` is the element the movement starts at (a row, the clock strip). It
 *   carries the name only for the old snapshot, so the name is never on two
 *   elements at once (which would make the browser skip the transition).
 * - The element that appears must carry the same `view-transition-name` itself
 *   (inline style or CSS) while it is open.
 * - Without the API, or with reduced motion, the update simply runs.
 */
type VTDoc = Document & { startViewTransition?: (cb: () => void) => { finished: Promise<void> } };

const reduced = () =>
  typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

export function morph(update: () => void, from?: Element | null, name?: string): void {
  const doc = document as VTDoc;
  if (!doc.startViewTransition || reduced()) {
    update();
    return;
  }
  const el = from as HTMLElement | null | undefined;
  if (el && name) el.style.viewTransitionName = name;
  const vt = doc.startViewTransition(() => {
    if (el && name) el.style.viewTransitionName = '';
    flushSync(update);
  });
  vt.finished.catch(() => {}).finally(() => {
    if (el && name) el.style.viewTransitionName = '';
  });
}

/** The way back: the open element (named via CSS/inline) shrinks into `to`. */
export function morphBack(update: () => void, findTarget: () => Element | null, name: string): void {
  const doc = document as VTDoc;
  if (!doc.startViewTransition || reduced()) {
    update();
    return;
  }
  let target: HTMLElement | null = null;
  const vt = doc.startViewTransition(() => {
    flushSync(update);
    target = findTarget() as HTMLElement | null;
    if (target) target.style.viewTransitionName = name;
  });
  vt.finished.catch(() => {}).finally(() => {
    if (target) target.style.viewTransitionName = '';
  });
}
