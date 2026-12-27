import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type RefObject } from 'react';

/**
 * The CSS variable the few elements that sit below the canvas header on a
 * phone (the library, the right-hand column) set on themselves, from
 * useHeaderBottomPx. Never set on an element that holds the cards: a custom
 * property there restyles every card.
 */
export const HEADER_BOTTOM_VAR = '--builder-header-bottom';

/** Where the header ends while it has not been measured yet: one row of buttons. */
const DEFAULT_HEADER_BOTTOM = 64;

// How far down the canvas header reaches, in pixels from the canvas top; null while no canvas is open.
let headerBottom: number | null = null;
const listeners = new Set<() => void>();

function setHeaderBottom(next: number | null) {
  if (next === headerBottom) return;
  headerBottom = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * How far down the canvas header reaches, in pixels from the canvas top. Only
 * the components that place something below the header read it, and they
 * render again only when the header wraps onto another row.
 */
export function useHeaderBottomPx(): number {
  return useSyncExternalStore(subscribe, () => headerBottom) ?? DEFAULT_HEADER_BOTTOM;
}

/**
 * Measures the canvas header (`.builder-top-panel`) for useHeaderBottomPx.
 * The size comes from the ResizeObserver entry and the header's offset in the
 * canvas, both read after layout, so opening a canvas forces no layout; the
 * value goes to a small store, not to a style on the canvas.
 *
 * The canvas is not there while the project loads, so this looks again after
 * every render of the builder until it finds the header; once it watches one
 * that is still on the page, a render costs two comparisons.
 */
export function useHeaderBottom(canvasRef: RefObject<HTMLElement | null>) {
  const watched = useRef<{ canvas: HTMLElement; header: HTMLElement; observer?: ResizeObserver } | null>(null);
  useEffect(() => {
    const canvas = canvasRef.current;
    const current = watched.current;
    if (current && current.canvas === canvas && current.header.isConnected) return;
    current?.observer?.disconnect();
    watched.current = null;
    const header = canvas?.querySelector<HTMLElement>('.builder-top-panel');
    if (!canvas || !header) return;
    if (typeof ResizeObserver === 'undefined') {
      const bottom = header.getBoundingClientRect().bottom - canvas.getBoundingClientRect().top;
      setHeaderBottom(Math.max(0, Math.round(bottom)));
      watched.current = { canvas, header };
      return;
    }
    // The header is a panel of React Flow, whose box starts at the canvas top.
    const observer = new ResizeObserver(entries => {
      const entry = entries[entries.length - 1];
      const height = entry.borderBoxSize?.[0]?.blockSize ?? header.offsetHeight;
      setHeaderBottom(Math.max(0, Math.round(header.offsetTop + height)));
    });
    observer.observe(header);
    watched.current = { canvas, header, observer };
  });
  useEffect(
    () => () => {
      watched.current?.observer?.disconnect();
      setHeaderBottom(null);
    },
    [],
  );
}

/** What floats over the canvas beside a bar at its top: the library, the right-hand column, the device's properties. */
const SIDE_PANELS = '.builder-floating-panel, .builder-resource-dashboard, .builder-properties-panel';

/** Narrower than this between the panels, a bar takes the whole width of the canvas instead. */
const MIN_BAR_WIDTH = 320;

/**
 * Keeps a bar at the top of the canvas below the header and between the
 * panels that float beside it, so none of them covers its controls. Returns a
 * callback ref for the bar's outer element and its style. Measured when the
 * bar opens and when the canvas, a panel or the bar changes size: nothing
 * runs while the canvas pans or a card is dragged. The measuring waits for
 * the ResizeObserver, which runs after the browser has laid the page out, so
 * opening a bar forces no layout of its own; the insets are written to the
 * bar's style directly, so nothing renders again.
 */
export function useBarPlacement() {
  const barRef = useRef<HTMLElement | null>(null);
  const [attached, setAttached] = useState<HTMLElement | null>(null);
  const top = useHeaderBottomPx() + 8;
  const style = useMemo(() => ({ top, left: 0, right: 0 }), [top]);
  const ref = useCallback((element: HTMLElement | null) => {
    barRef.current = element;
    setAttached(element);
  }, []);
  useEffect(() => {
    const bar = barRef.current;
    const canvas = bar?.closest<HTMLElement>('.builder-canvas');
    if (!attached || !bar || !canvas) return;
    const panels = () => Array.from(document.querySelectorAll<HTMLElement>(SIDE_PANELS));
    let applied = { left: 0, right: 0 };
    const measure = () => {
      const area = canvas.getBoundingClientRect();
      const band = bar.getBoundingClientRect();
      let left = 0;
      let right = 0;
      for (const panel of panels()) {
        const box = panel.getBoundingClientRect();
        // Only a panel beside the bar's row can cover it.
        if (box.width === 0 || box.bottom <= band.top || box.top >= band.bottom) continue;
        if (box.left + box.width / 2 < area.left + area.width / 2) left = Math.max(left, box.right - area.left);
        else right = Math.max(right, area.right - box.left);
      }
      const next = area.width - left - right < MIN_BAR_WIDTH ? { left: 0, right: 0 } : { left, right };
      if (next.left === applied.left && next.right === applied.right) return;
      applied = next;
      bar.style.left = `${next.left}px`;
      bar.style.right = `${next.right}px`;
    };
    if (typeof ResizeObserver === 'undefined') {
      measure();
      return;
    }
    // The first callback comes once the bar is laid out.
    const observer = new ResizeObserver(measure);
    observer.observe(canvas);
    observer.observe(bar);
    for (const panel of panels()) observer.observe(panel);
    return () => observer.disconnect();
  }, [attached]);
  return { ref, style };
}
