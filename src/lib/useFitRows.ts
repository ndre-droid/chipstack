import { useLayoutEffect, type RefObject } from 'react';

/**
 * Size a list's rows to the panel it sits in.
 *
 * The TV's side panels used to size their rows off the window alone (`vmin`), which
 * cannot know how much of the column is actually left once the stats, the payouts
 * and the quip line have taken theirs — ten poker hands ran 14 px past the bottom of
 * the panel at 1280×720, while at 1080p seven chip values left half the column empty.
 *
 * This measures the element and writes `--row-fit` (px): the height each of `count`
 * rows may take after the element's header. CSS then uses
 * `min(<designed row>, var(--row-fit))`, so the row never grows past its design and
 * never overflows. `--row-wide` (px) is the width a row has, for lists whose rows are too
 * wide before they are too high. ResizeObserver rather than container query units because the TV
 * browsers we target include Chromium 87 (LG webOS 22), which has no `cqh`.
 */
export function useFitRows(ref: RefObject<HTMLElement | null>, count: number, headSelector: string) {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || count <= 0 || typeof ResizeObserver === 'undefined') return;
    const measure = () => {
      const head = el.querySelector<HTMLElement>(headSelector);
      const cs = getComputedStyle(el);
      const pad = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom);
      // offsetHeight, not getBoundingClientRect: the panel's own clientHeight is in
      // layout px, and the bounding box is in SCREEN px — under the TV zoom or the
      // phone's shrunken mirror the two differ and the rows came out the wrong size.
      const headH = head ? head.offsetHeight + parseFloat(getComputedStyle(head).marginBottom || '0') : 0;
      const avail = el.clientHeight - pad - headH;
      if (avail > 0) el.style.setProperty('--row-fit', `${Math.floor(avail / count)}px`);
      el.style.setProperty('--row-wide', `${Math.floor(el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight))}px`);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref, count, headSelector]);
}
