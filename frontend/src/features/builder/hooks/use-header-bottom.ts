import { useEffect, type RefObject } from 'react';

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
