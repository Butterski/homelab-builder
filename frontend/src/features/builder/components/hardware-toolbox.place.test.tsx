/**
 * The library floating over the canvas can never be lost: put at the very
 * bottom, unfolded there, or left low on a canvas that then shrinks, at least
 * 12rem of it stays in view below the header and its fold button with it.
 */
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../catalog/api/use-services', () => ({ useUserSelections: () => ({ data: undefined }) }));
vi.mock('../../catalog/api/use-hardware', () => ({ useHardwareFavorites: () => ({ data: undefined }) }));
vi.mock('../../catalog/api/use-hardware-blueprints', () => ({ useHardwareBlueprints: () => ({ data: undefined }) }));
vi.mock('../../catalog/components/hardware-blueprint-creator', () => ({ HardwareBlueprintCreator: () => null }));
vi.mock('../../inventory/components/inventory-panel', () => ({ InventoryPanel: () => null }));
vi.mock('../../integrations/components/integrations-panel', () => ({ IntegrationsPanel: () => null }));
vi.mock('./power-usage-panel', () => ({ PowerUsagePanel: () => null }));

import { HardwareToolbox } from './hardware-toolbox';
import { useBuilderStore } from '../store/builder-store';
import { useLibraryPanel } from '../store/library-panel';
import { FOLDED_LIBRARY_PX, LIBRARY_VISIBLE_PX } from '../lib/library-place';

// The canvas's size, as a ResizeObserver reports it; `resize` changes it later.
let observed: { callback: ResizeObserverCallback; target: Element } | null = null;
const canvas = { width: 1184, height: 900 };
function resize(width: number, height: number) {
  canvas.width = width;
  canvas.height = height;
  const entry = { target: observed!.target, contentRect: { width, height } } as unknown as ResizeObserverEntry;
  act(() => observed!.callback([entry], {} as ResizeObserver));
}

beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      callback: ResizeObserverCallback;
      constructor(callback: ResizeObserverCallback) {
        this.callback = callback;
      }
      observe(target: Element) {
        observed = { callback: this.callback, target };
        const entry = { target, contentRect: { ...canvas } } as unknown as ResizeObserverEntry;
        this.callback([entry], this as unknown as ResizeObserver);
      }
      disconnect() {}
    },
  );
  // The catalog is not asked for.
  useBuilderStore.setState({ availableServices: [{ id: 'svc', name: 'Jellyfin' }] as never });
  useLibraryPanel.setState({ minimized: false, makingRoom: false });
});

afterEach(() => {
  vi.unstubAllGlobals();
  canvas.width = 1184;
  canvas.height = 900;
});

function library() {
  render(
    <div className="builder-canvas">
      <HardwareToolbox buildId="build-1" />
    </div>,
  );
  const panel = document.querySelector<HTMLElement>('.builder-floating-panel')!;
  const place = () => ({
    top: parseFloat(panel.style.top),
    left: parseFloat(panel.style.left),
    maxHeight: panel.style.maxHeight === 'auto' ? null : parseFloat(panel.style.maxHeight),
  });
  // Dragged by its header, from where it is to a point on the screen.
  const drag = (dx: number, dy: number) => {
    const handle = screen.getByRole('heading', { name: 'Library' }).closest('[role="presentation"]')!;
    fireEvent.mouseDown(handle, { clientX: 100, clientY: 100 });
    fireEvent.mouseMove(window, { clientX: 100 + dx, clientY: 100 + dy });
    fireEvent.mouseUp(window);
  };
  return { panel, place, drag };
}

/** What shows of the library: from its top to the canvas bottom, or its whole height when that is less. */
const inView = (place: { top: number; maxHeight: number | null }, height: number) =>
  Math.min(place.maxHeight ?? LIBRARY_VISIBLE_PX, height - place.top);

describe('the library on the canvas', () => {
  it('folded, dragged to the very bottom and unfolded, keeps 12rem in view with its fold button', () => {
    const { place, drag } = library();
    fireEvent.click(screen.getByRole('button', { name: 'Minimize library panel' }));
    drag(0, 5000);
    // Folded it is its header alone, and goes down to the canvas's bottom edge.
    expect(place().top).toBe(900 - FOLDED_LIBRARY_PX.height);
    fireEvent.click(screen.getByRole('button', { name: 'Expand library panel' }));
    expect(place().maxHeight).toBeGreaterThanOrEqual(LIBRARY_VISIBLE_PX);
    expect(inView(place(), 900)).toBeGreaterThanOrEqual(LIBRARY_VISIBLE_PX);
    expect(screen.getByRole('button', { name: 'Minimize library panel' })).toBeInTheDocument();
  });

  it('dragged open to the bottom right stays in the canvas, below the header', () => {
    const { place, drag } = library();
    drag(5000, 5000);
    expect(place().left).toBeLessThanOrEqual(1184 - LIBRARY_VISIBLE_PX);
    expect(inView(place(), 900)).toBeGreaterThanOrEqual(LIBRARY_VISIBLE_PX);
    drag(-5000, -5000);
    expect(place()).toMatchObject({ left: 0, top: 64 + 8 });
  });

  it('left low on a canvas that gets shorter and narrower moves up into it, and back when it grows', () => {
    const { place, drag } = library();
    drag(600, 300);
    const low = place();
    resize(500, 560);
    expect(place().left).toBeLessThanOrEqual(500 - LIBRARY_VISIBLE_PX);
    expect(inView(place(), 560)).toBeGreaterThanOrEqual(LIBRARY_VISIBLE_PX);
    resize(1184, 900);
    expect(place()).toEqual(low);
  });

  it('on a canvas too short for the room under it, still shows 12rem below the header', () => {
    canvas.height = 300;
    const { place } = library();
    expect(place().top).toBe(64 + 8);
    expect(place().maxHeight).toBe(LIBRARY_VISIBLE_PX);
  });
});
