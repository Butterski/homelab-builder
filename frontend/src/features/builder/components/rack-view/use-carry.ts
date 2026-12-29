import { useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';
import { sameDrop, type RackDrop } from '../../lib/rack/drop';
import type { Carried } from './rack-view-model';

// Dragging in the rack view, with the pointer: a panel, an accessory or a strip
// in the elevation, or a device or accessory from the tray. A press that does
// not move 4 px is a click. While something is carried, the elevation shows
// where it would go (the drop) and the tray says it would take it out.

/** A press moves this far before it is a drag. */
const DRAG_START_PX = 4;
/** Near the top or bottom of the scrolled area, each move of the pointer scrolls it this much. */
const EDGE_PX = 40;
const EDGE_STEP_PX = 24;

export interface CarryState {
  carried: Carried;
  drop: RackDrop | null;
  overTray: boolean;
}

interface CarryOptions {
  areaRef: RefObject<HTMLElement | null>;
  trayRef: RefObject<HTMLElement | null>;
  ghostRef: RefObject<HTMLElement | null>;
  /** Scrolled when the pointer nears its top or bottom edge. */
  scrollRef: RefObject<HTMLElement | null>;
  /** Where the pointer lands over the elevation; null when it is not over it. */
  dropAt: (client: { x: number; y: number }, carried: Carried) => RackDrop | null;
  /** Called on release: over the elevation with its drop, or over the tray. */
  finish: (carried: Carried, target: RackDrop | 'tray') => void;
}

const inside = (element: HTMLElement | null, x: number, y: number) => {
  if (!element) return false;
  const box = element.getBoundingClientRect();
  return x >= box.left && x < box.right && y >= box.top && y < box.bottom;
};

export function useCarry(options: CarryOptions) {
  const latest = useRef(options);
  useLayoutEffect(() => {
    latest.current = options;
  });
  const [state, setState] = useState<CarryState | null>(null);
  const stop = useRef<(() => void) | null>(null);

  // A drag left running when the view closes is let go.
  useEffect(() => () => stop.current?.(), []);

  const begin = useCallback((carried: Carried, event: ReactPointerEvent, onClick?: () => void) => {
    if (event.button !== 0) return;
    event.stopPropagation();
    // No text is selected, and nothing scrolls to follow a selection, while it is carried.
    event.preventDefault();
    const start = { x: event.clientX, y: event.clientY };
    let carrying = false;
    let current: CarryState = { carried, drop: null, overTray: false };

    const place = (x: number, y: number) => {
      const { areaRef, trayRef, ghostRef, scrollRef, dropAt } = latest.current;
      if (ghostRef.current) ghostRef.current.style.transform = `translate(${x + 12}px, ${y + 12}px)`;
      const scroller = scrollRef.current?.getBoundingClientRect();
      if (scroller && x >= scroller.left && x < scroller.right) {
        if (y < scroller.top + EDGE_PX && y >= scroller.top) scrollRef.current?.scrollBy?.({ top: -EDGE_STEP_PX });
        else if (y > scroller.bottom - EDGE_PX && y <= scroller.bottom) scrollRef.current?.scrollBy?.({ top: EDGE_STEP_PX });
      }
      const overTray = inside(trayRef.current, x, y);
      const drop = !overTray && inside(areaRef.current, x, y) ? dropAt({ x, y }, carried) : null;
      if (current.overTray === overTray && sameDrop(current.drop, drop)) return;
      current = { carried, drop, overTray };
      setState(current);
    };
    const onMove = (move: PointerEvent) => {
      if (!carrying) {
        if (Math.hypot(move.clientX - start.x, move.clientY - start.y) < DRAG_START_PX) return;
        carrying = true;
        setState(current);
      }
      place(move.clientX, move.clientY);
    };
    const end = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', end);
      stop.current = null;
      setState(null);
    };
    const onUp = (up: PointerEvent) => {
      if (carrying) place(up.clientX, up.clientY);
      end();
      if (!carrying) {
        onClick?.();
        return;
      }
      if (current.overTray) latest.current.finish(carried, 'tray');
      else if (current.drop) latest.current.finish(carried, current.drop);
    };
    stop.current?.();
    stop.current = end;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', end);
  }, []);

  return { carry: state, begin };
}
