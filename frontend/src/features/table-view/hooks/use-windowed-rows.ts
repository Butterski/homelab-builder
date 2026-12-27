import { useCallback, useEffect, useRef, useState, type UIEvent } from 'react';

/** Marks the data rows of a windowed table, so their height can be measured. */
export const WINDOWED_ROW_ATTRIBUTE = 'data-windowed-row';

/**
 * Which rows to render for a scroll position: those in view plus `overscan` on
 * each side, with spacer heights above and below that keep the full scroll height.
 * `extras[i]`, when given, is the height added below the rows before row i (a
 * line under a row, such as its warnings); it has `count + 1` entries.
 */
export function windowOf(
  count: number,
  scrollTop: number,
  viewport: number,
  rowHeight: number,
  overscan: number,
  extras?: ArrayLike<number>,
) {
  if (!extras) {
    const start = Math.min(count, Math.max(0, Math.floor(scrollTop / rowHeight) - overscan));
    const end = Math.min(count, Math.ceil((scrollTop + viewport) / rowHeight) + overscan);
    return { start, end, padTop: start * rowHeight, padBottom: (count - end) * rowHeight };
  }
  const top = (index: number) => index * rowHeight + extras[index];
  // The first row whose bottom lies below `offset`, by binary search over the row tops.
  const rowAt = (offset: number) => {
    let low = 0;
    let high = count;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (top(middle + 1) <= offset) low = middle + 1;
      else high = middle;
    }
    return low;
  };
  const start = Math.max(0, rowAt(scrollTop) - overscan);
  const end = Math.min(count, rowAt(scrollTop + viewport) + 1 + overscan);
  return { start, end, padTop: top(start), padBottom: top(count) - top(end) };
}

/**
 * The window of a long table. The row height starts at `estimate`; a
 * `ResizeObserver` then reports the scroller's height and the height of the
 * first rendered row once the browser has laid them out, so nothing here forces
 * a layout. The scroller needs `overflow-anchor: none`: scroll anchoring would
 * otherwise move the view each time the spacers change. Rows taller than the
 * others pass `extras` (see `windowOf`); only the data rows carry
 * `WINDOWED_ROW_ATTRIBUTE`.
 */
export function useWindowedRows(count: number, estimate = 36, overscan = 10, extras?: ArrayLike<number>) {
  // A callback ref: the scroller is observed once it is mounted.
  const [element, ref] = useState<HTMLDivElement | null>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [height, setHeight] = useState(720);
  const [rowHeight, setRowHeight] = useState(estimate);
  const observer = useRef<ResizeObserver | null>(null);

  useEffect(() => {
    if (!element || typeof ResizeObserver === 'undefined') return;
    const resize = new ResizeObserver(entries => {
      for (const entry of entries) {
        // The entry carries the border-box height: reading it forces no layout.
        const measured = entry.borderBoxSize?.[0]?.blockSize ?? entry.contentRect.height;
        if (entry.target === element) {
          if (measured > 0) setHeight(measured);
        } else if (measured > 0) {
          setRowHeight(previous => (Math.abs(measured - previous) > 0.5 ? measured : previous));
        }
      }
    });
    resize.observe(element);
    observer.current = resize;
    return () => {
      resize.disconnect();
      observer.current = null;
    };
  }, [element]);

  const range = windowOf(count, scrollTop, height, rowHeight, overscan, extras);

  // Watch the first rendered row; a scroll that unmounts it hands the watch to the
  // new first row. This effect runs after the one above, so the observer exists.
  useEffect(() => {
    const resize = observer.current;
    const row = element?.querySelector(`[${WINDOWED_ROW_ATTRIBUTE}]`);
    if (!resize || !row) return;
    resize.observe(row);
    return () => resize.unobserve(row);
  }, [element, range.start, count]);

  const onScroll = useCallback((event: UIEvent<HTMLElement>) => {
    setScrollTop(event.currentTarget.scrollTop);
  }, []);

  return { ref, onScroll, ...range };
}
