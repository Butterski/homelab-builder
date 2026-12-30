import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from 'react';
import { sameDrop, type RackDrop } from '../../lib/rack/drop';
import type { Carried } from './rack-view-model';

// Dragging in the rack view, with the pointer: a panel, an accessory or a strip
// in the elevation, or a device or accessory from the tray. A press that does
// not move 4 px is a click. While something is carried, the elevation shows
// where it would go (the drop), the tray says it would take it out, the view
// keeps the zoom and faces it had when the drag began, and Escape lets go
// without changing anything. Near the top or bottom of the scrolled area the
// view scrolls, also while the pointer rests there; that stops with the drag.

/** A press moves this far, in screen px, before it is a drag. */
const DRAG_START_PX = 4;
/** Near the top or bottom of the scrolled area the view scrolls by this much a frame. */
const EDGE_PX = 40;
const EDGE_STEP_PX = 12;

export interface CarryState<View> {
  carried: Carried;
  drop: RackDrop | null;
  overTray: boolean;
  /** What the view showed when the drag began: it is drawn so until the drop. */
  view: View;
}

interface CarryOptions<View> {
  areaRef: RefObject<HTMLElement | null>;
  trayRef: RefObject<HTMLElement | null>;
  ghostRef: RefObject<HTMLElement | null>;
  scrollRef: RefObject<HTMLElement | null>;
  /** Where the pointer lands over the elevation, as the view was when the drag began. */
  dropAt: (client: { x: number; y: number }, carried: Carried, view: View) => RackDrop | null;
  /** Called on release: over the elevation with its drop, or over the tray. */
  finish: (carried: Carried, target: RackDrop | 'tray') => void;
}

const inside = (element: HTMLElement | null, x: number, y: number) => {
  if (!element) return false;
  const box = element.getBoundingClientRect();
  return x >= box.left && x < box.right && y >= box.top && y < box.bottom;
};

export function useCarry<View>(options: CarryOptions<View>) {
  const latest = useRef(options);
  useLayoutEffect(() => {
    latest.current = options;
  });
  const [state, setState] = useState<CarryState<View> | null>(null);
  const stop = useRef<(() => void) | null>(null);

  // A drag left running when the view closes is let go.
  useEffect(() => () => stop.current?.(), []);

  const begin = useCallback((carried: Carried, event: ReactPointerEvent, view: View, onClick?: () => void) => {
    if (event.button !== 0) return;
    event.stopPropagation();
    // No text is selected, and nothing scrolls to follow a selection, while it is carried.
    event.preventDefault();
    const start = { x: event.clientX, y: event.clientY };
    let pointer = start;
    let carrying = false;
    let frame = 0;
    let current: CarryState<View> = { carried, drop: null, overTray: false, view };

    const place = () => {
      const { x, y } = pointer;
      const { areaRef, trayRef, ghostRef, dropAt } = latest.current;
      if (ghostRef.current) ghostRef.current.style.transform = `translate(${x + 12}px, ${y + 12}px)`;
      const overTray = inside(trayRef.current, x, y);
      const drop = !overTray && inside(areaRef.current, x, y) ? dropAt({ x, y }, carried, view) : null;
      if (current.overTray === overTray && sameDrop(current.drop, drop)) return;
      current = { ...current, drop, overTray };
      setState(current);
    };
    // Scrolls while the pointer is near an edge, one step a frame, and places again under it.
    const edgeScroll = () => {
      frame = 0;
      const scroller = latest.current.scrollRef.current;
      const box = scroller?.getBoundingClientRect();
      if (!scroller || !box || pointer.x < box.left || pointer.x >= box.right) return;
      const step =
        pointer.y >= box.top && pointer.y < box.top + EDGE_PX
          ? -EDGE_STEP_PX
          : pointer.y <= box.bottom && pointer.y > box.bottom - EDGE_PX
            ? EDGE_STEP_PX
            : 0;
      if (step === 0) return;
      const before = scroller.scrollTop;
      scroller.scrollTop = before + step;
      if (scroller.scrollTop === before) return;
      place();
      frame = requestAnimationFrame(edgeScroll);
    };
    const onMove = (move: PointerEvent) => {
      pointer = { x: move.clientX, y: move.clientY };
      if (!carrying) {
        if (Math.hypot(pointer.x - start.x, pointer.y - start.y) < DRAG_START_PX) return;
        carrying = true;
        setState(current);
      }
      place();
      if (!frame && typeof requestAnimationFrame === 'function') frame = requestAnimationFrame(edgeScroll);
    };
    const end = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', end);
      window.removeEventListener('keydown', onKey, true);
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      stop.current = null;
      setState(null);
    };
    const onUp = (up: PointerEvent) => {
      pointer = { x: up.clientX, y: up.clientY };
      if (carrying) place();
      end();
      if (!carrying) {
        onClick?.();
        return;
      }
      if (current.overTray) latest.current.finish(carried, 'tray');
      else if (current.drop) latest.current.finish(carried, current.drop);
    };
    // Escape lets go of what is carried; it does not reach the view, which would close.
    const onKey = (key: KeyboardEvent) => {
      if (key.key !== 'Escape') return;
      key.preventDefault();
      key.stopPropagation();
      end();
    };
    stop.current?.();
    stop.current = end;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', end);
    window.addEventListener('keydown', onKey, true);
  }, []);

  return { carry: state, begin };
}
