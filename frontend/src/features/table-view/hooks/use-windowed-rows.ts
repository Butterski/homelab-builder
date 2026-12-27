import { useCallback, useLayoutEffect, useState, type UIEvent } from 'react';

/**
 * Which rows of a long table to render: those in the scrolled view plus
 * `overscan` on each side. Spacer rows of padTop and padBottom pixels keep the
 * scroll height of the whole table.
 */
export function useWindowedRows(count: number, rowHeight = 36, overscan = 10) {
  // A callback ref: the scroller is measured once it is mounted.
  const [element, ref] = useState<HTMLDivElement | null>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [height, setHeight] = useState(720);

  useLayoutEffect(() => {
    if (!element) return;
    const measure = () => setHeight(element.clientHeight || 720);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [element]);

  const onScroll = useCallback((event: UIEvent<HTMLElement>) => {
    setScrollTop(event.currentTarget.scrollTop);
  }, []);

  const start = Math.min(count, Math.max(0, Math.floor(scrollTop / rowHeight) - overscan));
  const end = Math.min(count, Math.ceil((scrollTop + height) / rowHeight) + overscan);
  return {
    ref,
    onScroll,
    start,
    end,
    padTop: start * rowHeight,
    padBottom: (count - end) * rowHeight,
  };
}
