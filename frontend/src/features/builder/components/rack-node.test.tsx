import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import type { HardwareSpec } from '../../../types';
import type { RackDrop } from '../lib/rack/drop';
import type { RackView } from '../lib/rack/view';
import { rackBox, rackSpecOf, unitsRect, type RackFace } from '../lib/rack/geometry';
import { useRackHover } from '../store/rack-hover';
import { useRackView } from '../store/rack-view';
import { RackNode } from './rack-node';

const initial = () => ({
  rackDrop: null as RackDrop | null,
  selectedRackItem: null,
  selectedNodeId: null,
  hardwareNodes: [],
  setRackDrop: vi.fn(),
  selectRackItem: vi.fn(),
  updateRackItem: vi.fn(),
});
const store = vi.hoisted(() => ({ state: {} as ReturnType<typeof initial> }));
const flow = vi.hoisted(() => ({ zoom: 1 }));

beforeEach(() => {
  store.state = initial();
});

afterEach(() => {
  flow.zoom = 1;
  useRackView.getState().close();
  useRackHover.setState({ rackId: null });
});

// The toolbar is shown only while React Flow is told to show it.
vi.mock('@xyflow/react', () => ({
  useOptionsStore: (selector: (state: unknown) => unknown) => selector({ nodesDraggable: true }),
  useViewportStore: (selector: (state: unknown) => unknown) => selector({ transform: [0, 0, flow.zoom] }),
  useNodesStore: (selector: (state: unknown) => unknown) => selector({ nodeLookup: new Map() }),
  useReactFlow: () => ({ getInternalNode: () => undefined, screenToFlowPosition: (point: unknown) => point }),
  NodeToolbar: ({ children, isVisible }: { children: React.ReactNode; isVisible?: boolean }) =>
    isVisible ? <div data-testid="toolbar">{children}</div> : null,
  Position: { Top: 'top' },
}));

vi.mock('../store/builder-store', () => ({
  useBuilderStore: Object.assign((selector: (state: unknown) => unknown) => selector(store.state), {
    getState: () => store.state,
  }),
}));

const view = (faces: RackFace[], front = 1, rear = 0): RackView => ({
  faces,
  used: { front, rear },
  watts: 412,
  heatBtu: 1406,
  shadows: [],
  clashIds: [],
  key: '',
});

function rack(
  details: HardwareSpec,
  faces: RackFace[] = ['front'],
  rackView = view(faces),
  extra: Record<string, unknown> = {},
  selected = false,
) {
  return render(
    <RackNode
      id="rack"
      selected={selected}
      data={{ label: 'Main rack', details, rackFaces: faces, rackView, ...extra }}
      dragging={false}
      draggable
      selectable
      deletable
      zIndex={1}
      type="rack"
      positionAbsoluteX={0}
      positionAbsoluteY={0}
      isConnectable
    />,
  );
}

const unitsOf = (container: HTMLElement, face: RackFace, rail: 'left' | 'right' = 'left') =>
  [...container.querySelectorAll(`[data-face="${face}"] .rack-card-rail-${rail} .rack-card-unit`)].map(unit => unit.textContent);

describe('a rack card', () => {
  it('numbers its units on both rails, from the bottom by default, or from the top', () => {
    const { container, unmount } = rack({ rack_size: 4 });
    expect(unitsOf(container, 'front')).toEqual(['4', '3', '2', '1']);
    expect(unitsOf(container, 'front', 'right')).toEqual(['4', '3', '2', '1']);
    unmount();
    const top = rack({ rack_size: 4, rack_numbering: 'top' });
    expect(unitsOf(top.container, 'front')).toEqual(['1', '2', '3', '4']);
    expect(unitsOf(top.container, 'front', 'right')).toEqual(['1', '2', '3', '4']);
  });

  it('is drawn to scale, with its figures in the header', () => {
    const { container } = rack({ rack_size: 42 });
    const card = container.querySelector('.rack-card') as HTMLElement;
    const box = rackBox(rackSpecOf({ rack_size: 42 }), ['front']);
    expect(card.style.width).toBe(`${box.width}px`);
    expect(card.style.height).toBe(`${box.height}px`);
    expect(container.querySelector('.rack-card-figures')?.textContent).toBe('19" · 42U · 1 used · 41 free · 412 W · 1,406 BTU/h');
  });

  it('leaves out the heat, then the watts, on a narrow rack, never the units', () => {
    const { container, unmount } = rack({ rack_size: 8, rack_width: 10 });
    const figures = () => container.querySelector('.rack-card-figures') as HTMLElement;
    expect(figures().textContent).toBe('10" · 8U · 1 used · 7 free · 412 W');
    // The whole line is on hover.
    expect(figures().title).toBe('10" · 8U · 1 used · 7 free · 412 W · 1,406 BTU/h');
    unmount();

    const busy = rack({ rack_size: 60, rack_width: 10 }, ['front'], { ...view(['front'], 58), watts: 12_345, heatBtu: 42_121 });
    expect(busy.container.querySelector('.rack-card-figures')?.textContent).toBe('10" · 60U · 58 used · 2 free · 12,345 W');
  });

  it('offers the rack view above the rack while it is selected, and opens it on a double-click anywhere', () => {
    const { container, unmount } = rack({ rack_size: 6 });
    expect(screen.queryByRole('button', { name: /rack view/ })).toBeNull();
    // A double-click on its empty units.
    fireEvent.doubleClick(container.querySelector('[data-face="front"] .rack-card-rows') as HTMLElement);
    expect(useRackView.getState().rackId).toBe('rack');
    useRackView.getState().close();
    unmount();

    rack({ rack_size: 6 }, ['front'], view(['front']), {}, true);
    fireEvent.click(screen.getByRole('button', { name: 'Open Main rack in the rack view' }));
    expect(useRackView.getState().rackId).toBe('rack');
  });

  it('offers the rack view while a device mounted in it is pointed at', () => {
    rack({ rack_size: 6 });
    expect(screen.queryByRole('button', { name: /rack view/ })).toBeNull();
    // What a panel of this rack does on pointer enter.
    act(() => useRackHover.getState().enter('rack'));
    expect(screen.getByRole('button', { name: 'Open Main rack in the rack view' })).toBeInTheDocument();
    act(() => useRackHover.getState().enter('other rack'));
    expect(screen.queryByRole('button', { name: /rack view/ })).toBeNull();
  });

  it('cannot open the rack view on a shared canvas', () => {
    const { container } = rack({ rack_size: 6 }, ['front'], view(['front']), { fixedItems: true }, true);
    expect(screen.queryByRole('button', { name: /rack view/ })).toBeNull();
    fireEvent.doubleClick(container.querySelector('.rack-card') as HTMLElement);
    expect(useRackView.getState().rackId).toBeNull();
  });

  it('draws its name large and every fifth unit number when the canvas is zoomed far out', () => {
    flow.zoom = 0.3;
    const { container } = rack({ rack_size: 12 });
    expect(container.querySelector('.rack-card')).toHaveClass('is-far');
    expect(unitsOf(container, 'front')).toEqual(['10', '5', '1']);
    expect(container.querySelector('.rack-card-figures')).toBeNull();
  });

  it('keeps an accessory where it is when it is grabbed and wobbled, and moves it by whole units', () => {
    rack({ rack_size: 6, rack_items: [{ id: 'pp', kind: 'patch_panel', position: 2, units: 1 }] });
    const plate = screen.getByRole('button', { name: 'Patch panel' });
    const spec = rackSpecOf({ rack_size: 6 });
    const top = unitsRect(spec, ['front'], { slot: 2, units: 1, face: 'front', half: null }).y;
    const x = 200;
    // Grabbed low on the plate, then moved 12 px down: less than half a unit, nothing moves.
    fireEvent.pointerDown(plate, { button: 0, clientX: x, clientY: top + 28 });
    fireEvent.pointerMove(window, { clientX: x, clientY: top + 40 });
    fireEvent.pointerUp(window, { clientX: x, clientY: top + 40 });
    expect(store.state.updateRackItem).not.toHaveBeenCalled();

    // Moved one unit down from the same grab: it takes the next unit.
    fireEvent.pointerDown(plate, { button: 0, clientX: x, clientY: top + 28 });
    fireEvent.pointerMove(window, { clientX: x, clientY: top + 28 + 36 });
    fireEvent.pointerUp(window, { clientX: x, clientY: top + 28 + 36 });
    expect(store.state.updateRackItem).toHaveBeenCalledWith('rack', 'pp', { slot: 3 });
  });

  it('draws the rear beside the front, with the face names in the tray', () => {
    const { container } = rack({ rack_size: 6, rack_show_rear: true }, ['front', 'rear'], view(['front', 'rear'], 2, 1));
    expect(screen.getByText('Front')).toBeInTheDocument();
    expect(screen.getByText('Rear')).toBeInTheDocument();
    expect(unitsOf(container, 'rear')).toEqual(['6', '5', '4', '3', '2', '1']);
    expect(screen.getByText(/rear 1 used/)).toBeInTheDocument();
  });

  it('draws its accessories, and a blanking panel without its default name', () => {
    rack({
      rack_size: 6,
      rack_items: [
        { id: 'pp', kind: 'patch_panel', position: 0, units: 1, ports: 24 },
        { id: 'bl', kind: 'blank', position: 1, units: 1 },
      ],
    });
    expect(screen.getByRole('button', { name: 'Patch panel' })).toHaveTextContent('Patch panel');
    expect(screen.getByRole('button', { name: 'Blanking panel' })).toHaveTextContent('');
  });

  it('shows where a dragged device would go, and red when nothing fits', () => {
    store.state.rackDrop = { rackId: 'rack', deviceId: null, face: 'front', slot: 2, half: null, side: null, units: 2, fits: true, label: 'U3–U4' };
    const { container, unmount } = rack({ rack_size: 6 });
    expect(screen.getByRole('status')).toHaveTextContent('U3–U4');
    expect(container.querySelector('.rack-drop.is-refused')).toBeNull();
    unmount();

    store.state.rackDrop = { ...store.state.rackDrop, fits: false, label: 'No free 2U at the front' };
    const refused = rack({ rack_size: 6 });
    expect(refused.container.querySelector('.rack-drop.is-refused')).not.toBeNull();
    expect(screen.getAllByText('No free 2U at the front').length).toBeGreaterThan(0);
  });

  it('shows no preview of another rack', () => {
    store.state.rackDrop = { rackId: 'other', deviceId: null, face: 'front', slot: 0, half: null, side: null, units: 1, fits: true, label: 'U6' };
    rack({ rack_size: 6 });
    expect(screen.queryByRole('status')).toBeNull();
  });
});
