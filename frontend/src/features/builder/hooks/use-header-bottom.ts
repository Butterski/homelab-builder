import { useEffect, useState, type RefObject } from 'react';

/** The CSS variable on the canvas that holds how far down the canvas header reaches. */
export const HEADER_BOTTOM_VAR = '--builder-header-bottom';

/** The style of a bar that floats at the top of the canvas, just below its header. */
export const BELOW_HEADER_STYLE = { top: `calc(var(${HEADER_BOTTOM_VAR}, 4rem) + 0.5rem)` } as const;

/**
 * Keeps HEADER_BOTTOM_VAR on the canvas equal to the bottom of its header
 * (`.builder-top-panel`), in pixels from the canvas top, so bars placed below
 * it never cover its buttons when they wrap onto more rows. Writes the style
 * directly: nothing re-renders when the header changes size.
 */
export function useHeaderBottom(canvasRef: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const canvas = canvasRef.current;
    const header = canvas?.querySelector<HTMLElement>('.builder-top-panel');
    if (!canvas || !header) return;
    const measure = () => {
      const bottom = header.getBoundingClientRect().bottom - canvas.getBoundingClientRect().top;
      canvas.style.setProperty(HEADER_BOTTOM_VAR, `${Math.max(0, Math.round(bottom))}px`);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(header);
    observer.observe(canvas);
    return () => observer.disconnect();
  }, [canvasRef]);
}

/** What floats over the canvas beside a bar at its top: the library, the dashboard, the device's properties. */
const SIDE_PANELS = '.builder-floating-panel, .builder-resource-dashboard, .builder-properties-panel';

/** Narrower than this between the panels, a bar takes the whole width of the canvas instead. */
const MIN_BAR_WIDTH = 320;

/**
 * Keeps a bar at the top of the canvas below the header and between the
 * panels that float beside it, so none of them covers its controls. Returns a
 * callback ref for the bar's outer element and its style. Measured when the
 * bar opens and when the canvas, a panel or the bar changes size: nothing
 * runs while the canvas pans or a card is dragged.
 */
export function useBarPlacement() {
  const [bar, setBar] = useState<HTMLElement | null>(null);
  const [insets, setInsets] = useState({ left: 0, right: 0 });
  useEffect(() => {
    const canvas = bar?.closest<HTMLElement>('.builder-canvas');
    if (!bar || !canvas) return;
    const panels = () => Array.from(document.querySelectorAll<HTMLElement>(SIDE_PANELS));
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
      setInsets(current => (current.left === next.left && current.right === next.right ? current : next));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(canvas);
    observer.observe(bar);
    for (const panel of panels()) observer.observe(panel);
    return () => observer.disconnect();
  }, [bar]);
  return { ref: setBar, style: { ...BELOW_HEADER_STYLE, left: insets.left, right: insets.right } };
}
