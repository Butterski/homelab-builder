import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from 'react';
import { cn } from '../../../lib/utils';

const KEY_STEP = 20;

/** A width that depends on the room the aside and the canvas share. */
type Width = number | ((room: number) => number);

const widthIn = (width: Width, room: number) => (typeof width === 'number' ? width : width(room));

export interface ResizableAsideProps {
  children: ReactNode;
  className?: string;
  /** Where the width is remembered on this browser. */
  storageKey: string;
  /** The name of the divider: "Resize the side panel". */
  resizeLabel: string;
  /** The aside's own accessible name, when it needs one. */
  label?: string;
  defaultWidth: Width;
  minWidth: number;
  maxWidth: Width;
  /**
   * Below this breakpoint the aside covers the canvas, full width, without a
   * divider. It also covers it when the room is too small for its minimum.
   */
  overlayBelow: 'md' | 'lg';
  /** Told the aside's width and the room it shares with the canvas whenever either changes. */
  onLayout?: (layout: { width: number; room: number }) => void;
}

// Tailwind sees only whole class names.
const OVERLAY: Record<ResizableAsideProps['overlayBelow'], { aside: string; divider: string }> = {
  md: { aside: 'max-md:absolute max-md:inset-y-0 max-md:right-0 max-md:z-40 max-md:!w-full', divider: 'max-md:hidden' },
  lg: { aside: 'max-lg:absolute max-lg:inset-y-0 max-lg:right-0 max-lg:z-40 max-lg:!w-full', divider: 'max-lg:hidden' },
};

function readStored(key: string): number | null {
  try {
    const stored = Number(localStorage.getItem(key));
    if (Number.isFinite(stored) && stored > 0) return stored;
  } catch {
    // No storage: the default width is fine.
  }
  return null;
}

function remember(key: string, width: number) {
  try {
    localStorage.setItem(key, String(width));
  } catch {
    // See readStored.
  }
}

/**
 * The width the aside and the canvas share: the row, less every sibling that
 * keeps its own width (another aside). Siblings that grow (the canvas) and
 * those laid over the row are not counted. Without a layout (a test), the window.
 */
function roomOf(aside: HTMLElement | null): number {
  const row = aside?.parentElement;
  if (!aside || !row || row.clientWidth <= 0) return window.innerWidth;
  let room = row.clientWidth;
  for (const sibling of Array.from(row.children)) {
    if (sibling === aside || !(sibling instanceof HTMLElement)) continue;
    const style = getComputedStyle(sibling);
    if (style.position === 'absolute' || style.position === 'fixed' || Number(style.flexGrow) > 0) continue;
    room -= sibling.offsetWidth;
  }
  return room;
}

/**
 * A panel at the right of the canvas whose left edge can be dragged, or moved
 * with the arrow keys (Home and End for the limits), to change its width. The
 * width is remembered on this browser and kept within the limits as the window
 * changes; React Flow measures its own box, and a resize event tells the rest.
 * Used by the side panel and the rack view.
 */
export function ResizableAside({
  children,
  className,
  storageKey,
  resizeLabel,
  label,
  defaultWidth,
  minWidth,
  maxWidth,
  overlayBelow,
  onLayout,
}: ResizableAsideProps) {
  const asideRef = useRef<HTMLElement>(null);
  const [room, setRoom] = useState(() => window.innerWidth);
  const max = Math.max(0, Math.round(widthIn(maxWidth, room)));
  // Too little room for its minimum next to the canvas: it covers the canvas.
  const cramped = max < minWidth;
  const clamp = useCallback(
    (width: number) => Math.min(Math.max(Math.round(width), minWidth), Math.max(max, minWidth)),
    [max, minWidth],
  );
  const [wanted, setWanted] = useState<number | null>(() => readStored(storageKey));
  const width = clamp(wanted ?? widthIn(defaultWidth, room));
  const drag = useRef<{ startX: number; startWidth: number } | null>(null);

  // The room is measured before the first paint and again whenever the window changes.
  useLayoutEffect(() => {
    const measure = () => setRoom(roomOf(asideRef.current));
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, []);

  const commit = (next: number) => {
    setWanted(next);
    remember(storageKey, next);
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    drag.current = { startX: event.clientX, startWidth: width };
    event.currentTarget.setPointerCapture?.(event.pointerId);
    event.preventDefault();
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (!drag.current) return;
    // The aside is on the right: dragging left makes it wider.
    setWanted(clamp(drag.current.startWidth + drag.current.startX - event.clientX));
  };
  const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    if (!drag.current) return;
    drag.current = null;
    event.currentTarget.releasePointerCapture?.(event.pointerId);
    remember(storageKey, width);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const next =
      event.key === 'ArrowLeft'
        ? width + KEY_STEP
        : event.key === 'ArrowRight'
          ? width - KEY_STEP
          : event.key === 'Home'
            ? minWidth
            : event.key === 'End'
              ? max
              : null;
    if (next === null) return;
    event.preventDefault();
    event.stopPropagation();
    commit(clamp(next));
  };

  // A canvas that changes size has to be told, or it keeps its old viewport.
  useEffect(() => {
    window.dispatchEvent(new Event('resize'));
  }, [width, cramped]);
  useEffect(() => {
    onLayout?.({ width, room });
  }, [onLayout, width, room]);

  return (
    <aside
      ref={asideRef}
      aria-label={label}
      className={cn(
        'relative flex h-full shrink-0 flex-col border-l bg-card',
        OVERLAY[overlayBelow].aside,
        cramped && 'absolute inset-y-0 right-0 z-40 !w-full',
        className,
      )}
      style={{ width }}
    >
      {!cramped && (
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label={resizeLabel}
          aria-valuemin={minWidth}
          aria-valuemax={Math.max(max, minWidth)}
          aria-valuenow={width}
          tabIndex={0}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onKeyDown={onKeyDown}
          className={cn(
            'builder-side-resizer absolute inset-y-0 -left-1 z-10 w-2 cursor-col-resize touch-none outline-none',
            OVERLAY[overlayBelow].divider,
          )}
        />
      )}
      {children}
    </aside>
  );
}

/**
 * The panel beside the canvas (assistant, list of proposed changes). On a
 * narrow screen it covers the canvas and has no width of its own.
 */
export function SidePanelShell({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <ResizableAside
      storageKey="hlb-side-panel-width"
      resizeLabel="Resize the side panel"
      defaultWidth={380}
      minWidth={320}
      maxWidth={640}
      overlayBelow="md"
      className={cn('builder-side-panel', className)}
    >
      {children}
    </ResizableAside>
  );
}
