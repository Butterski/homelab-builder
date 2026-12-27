import { useCallback, useLayoutEffect, useState, type UIEvent } from 'react';

/** Marks the data rows of a windowed table, so their height can be measured. */
export const WINDOWED_ROW_ATTRIBUTE = 'data-windowed-row';

/**
 * Which rows to render for a scroll position: those in view plus `overscan` on
 * each side, with spacer heights above and below that keep the full scroll height.
 */
export function windowOf(count: number, scrollTop: number, viewport: number, rowHeight: number, overscan: number) {
  const start = Math.min(count, Math.max(0, Math.floor(scrollTop / rowHeight) - overscan));
  const end = Math.min(count, Math.ceil((scrollTop + viewport) / rowHeight) + overscan);
  return { start, end, padTop: start * rowHeight, padBottom: (count - end) * rowHeight };
}

/** The height of a rendered data row, else the previous figure. */
function measuredRowHeight(scroller: Element, previous: number): number {
  const measured = scroller.querySelector(`[${WINDOWED_ROW_ATTRIBUTE}]`)?.getBoundingClientRect().height ?? 0;
  return measured > 0 && Math.abs(measured - previous) > 0.5 ? measured : previous;
}

/**
 * The window of a long table. The row height starts at `estimate` and is then
 * read from a rendered row when the table is resized or scrolled, so the spacers match the rows the browser draws.
 * The scroller needs `overflow-anchor: none`: scroll anchoring would otherwise
 * move the view each time the spacers change.
 */
export function useWindowedRows(count: number, estimate = 53, overscan = 10) {
  // A callback ref: the scroller is measured once it is mounted.
  const [element, ref] = useState<HTMLDivElement | null>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [height, setHeight] = useState(720);
  const [rowHeight, setRowHeight] = useState(estimate);

  useLayoutEffect(() => {
    if (!element) return;
    const measure = () => {
      setHeight(element.clientHeight || 720);
      setRowHeight(previous => measuredRowHeight(element, previous));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [element]);

  // A row drawn taller or shorter than assumed corrects the window on the next scroll.
  const onScroll = useCallback((event: UIEvent<HTMLElement>) => {
    const scroller = event.currentTarget;
    setRowHeight(previous => measuredRowHeight(scroller, previous));
    setScrollTop(scroller.scrollTop);
  }, []);

  return { ref, onScroll, ...windowOf(count, scrollTop, height, rowHeight, overscan) };
}
