import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('@/features/builder/api/builds', () => ({ buildApi: {} }));
vi.mock('@/features/builder/api/proposals', () => ({ proposalApi: {} }));

import type { HardwareNode } from '@/types';
import { useBuilderStore, type ProposalPreviewState } from '@/features/builder/store/builder-store';
import { useRackView } from '@/features/builder/store/rack-view';
import {
  RACK_EQUIPMENT_PX,
  RACK_HEADER_PX,
  RACK_UNIT_PX,
  elevationWidth,
  equipmentLeft,
  mountOf,
  unitTop,
} from '@/features/builder/lib/rack/geometry';
import { RackViewHost } from './rack-view-pane';

const RACK = 'aaaaaaaa-0000-4000-8000-000000000001';
const SWITCH = 'aaaaaaaa-0000-4000-8000-000000000002';
const SERVER = 'aaaaaaaa-0000-4000-8000-000000000003';

/** Where the elevation and the tray stand on the "screen" of the test. */
const AREA = { left: 100, top: 50 };
const TRAY = { left: 0, top: 2000, width: 3000, height: 200 };

const rack = (details: HardwareNode['details'] = {}): HardwareNode => ({
  id: RACK,
  type: 'rack',
  name: 'Main rack',
  x: 0,
  y: 0,
  details: { rack_size: 12, ...details },
});

function setUp(rackDetails?: HardwareNode['details']) {
  useBuilderStore.getState().clearCurrentBuild();
  useBuilderStore.setState({ currentBuildId: 'b1', currentRevision: 1, buildStatus: 'ready' });
  const store = useBuilderStore.getState();
  store.addHardware(rack(rackDetails));
  store.addHardware({ id: SWITCH, type: 'switch', name: 'Core switch', x: 0, y: 0, parent_id: RACK, details: { rack_position: 0 } });
  store.addHardware({ id: SERVER, type: 'server_v2', name: 'Spare server', x: 600, y: 0, details: {} });
  useBuilderStore.setState({ historyPast: [], historyFuture: [] });
  useRackView.setState({ rackId: RACK });
  return render(<RackViewHost />);
}

const device = (id: string) => useBuilderStore.getState().hardwareNodes.find(node => node.id === id)!;
const slotOf = (id: string) => mountOf(device(id).type, device(id).details).slot;
const elevation = () => screen.getByRole('region', { name: 'Elevation of Main rack' });

/** The pointer over the rack card point `point`, at `zoom`, with only the front drawn (crop x 0, y below the header). */
const clientAt = (point: { x: number; y: number }, zoom: number) => ({
  clientX: AREA.left + point.x * zoom,
  clientY: AREA.top + (point.y - RACK_HEADER_PX) * zoom,
});

function drag(element: Element, from: { clientX: number; clientY: number }, to: { clientX: number; clientY: number }) {
  fireEvent.pointerDown(element, { button: 0, pointerId: 1, ...from });
  fireEvent.pointerMove(window, { pointerId: 1, clientX: from.clientX + 10, clientY: from.clientY + 10 });
  fireEvent.pointerMove(window, { pointerId: 1, ...to });
  fireEvent.pointerUp(window, { pointerId: 1, ...to });
}

beforeEach(() => {
  localStorage.clear();
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const box = (left: number, top: number, width: number, height: number) =>
      ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) }) as DOMRect;
    if (this.hasAttribute('data-rack-view-area')) {
      return box(AREA.left, AREA.top, parseFloat(this.style.width) || 0, parseFloat(this.style.height) || 0);
    }
    if (this.classList.contains('rack-view-tray')) return box(TRAY.left, TRAY.top, TRAY.width, TRAY.height);
    return box(0, 0, 0, 0);
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  act(() => useRackView.setState({ rackId: null }));
});

describe('The rack view on the builder store', () => {
  it('opens on a rack and closes with its button, Escape, and Ctrl+Shift+R', async () => {
    setUp();
    expect(elevation()).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Core switch, U12, front' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Close the rack view' }));
    expect(useRackView.getState().rackId).toBeNull();
    expect(screen.queryByRole('region', { name: /Elevation/ })).toBeNull();

    // The shortcut opens the rack of the selected device.
    act(() => useBuilderStore.getState().selectNode(SWITCH));
    fireEvent.keyDown(window, { key: 'R', code: 'KeyR', ctrlKey: true, shiftKey: true });
    expect(useRackView.getState().rackId).toBe(RACK);

    // Escape clears the selection first, then closes.
    fireEvent.keyDown(await screen.findByRole('region', { name: 'Elevation of Main rack' }), { key: 'Escape' });
    expect(useBuilderStore.getState().selectedNodeId).toBeNull();
    expect(useRackView.getState().rackId).toBe(RACK);
    fireEvent.keyDown(elevation(), { key: 'Escape' });
    expect(useRackView.getState().rackId).toBeNull();
  });

  it('resizes with the keyboard within its limits and remembers the width', () => {
    setUp();
    // Without a layout the room is the window (1024 px): half of it, from 420 to 1024 - 360.
    const divider = screen.getByRole('separator', { name: 'Resize the rack view' });
    expect(divider).toHaveAttribute('aria-valuenow', '512');
    expect(divider).toHaveAttribute('aria-valuemin', '420');
    expect(divider).toHaveAttribute('aria-valuemax', '664');

    fireEvent.keyDown(divider, { key: 'ArrowLeft' });
    expect(divider).toHaveAttribute('aria-valuenow', '532');
    fireEvent.keyDown(divider, { key: 'End' });
    fireEvent.keyDown(divider, { key: 'ArrowLeft' });
    expect(divider).toHaveAttribute('aria-valuenow', '664');
    fireEvent.keyDown(divider, { key: 'Home' });
    fireEvent.keyDown(divider, { key: 'ArrowRight' });
    expect(divider).toHaveAttribute('aria-valuenow', '420');
    expect(localStorage.getItem('hlb-rack-view-width')).toBe('420');
  });

  it('moves a device to the units under the pointer at 125% in one undo step', () => {
    setUp();
    fireEvent.click(screen.getByRole('button', { name: /set to 100%/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
    expect(screen.getByRole('button', { name: /Zoom 125%/ })).toBeInTheDocument();

    const panel = screen.getByRole('button', { name: 'Core switch, U12, front' });
    const middle = equipmentLeft({ width: 19 }, ['front'], 'front') + RACK_EQUIPMENT_PX[19] / 2;
    const from = clientAt({ x: middle, y: unitTop(0) + RACK_UNIT_PX / 2 }, 1.25);
    const to = clientAt({ x: middle, y: unitTop(5) + RACK_UNIT_PX / 2 }, 1.25);
    drag(panel, from, to);

    expect(slotOf(SWITCH)).toBe(5);
    expect(useBuilderStore.getState().historyPast).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Core switch, U7, front' })).toBeInTheDocument();
    act(() => useBuilderStore.getState().undo());
    expect(slotOf(SWITCH)).toBe(0);
  });

  it('takes a device out when it is dropped on the tray', () => {
    setUp();
    const panel = screen.getByRole('button', { name: 'Core switch, U12, front' });
    drag(panel, { clientX: AREA.left + 200, clientY: AREA.top + 30 }, { clientX: 500, clientY: TRAY.top + 50 });

    const out = device(SWITCH);
    expect(out.parent_id).toBeUndefined();
    expect(out.details?.rack_position).toBeUndefined();
    // Beside the rack, on the canvas.
    expect(out.x).toBe(elevationWidth(19) + 40);
    expect(within(screen.getByRole('group', { name: 'Tray' })).getByRole('button', { name: /Core switch/ })).toBeInTheDocument();
  });

  it('adds an accessory at a free unit from the "+" menu', async () => {
    setUp();
    const user = userEvent.setup();
    elevation().focus();
    // The cursor starts at the top unit (the switch), then goes one down.
    await user.keyboard('{ArrowDown}{ArrowDown}{Enter}');
    await user.click(await screen.findByRole('menuitem', { name: 'Shelf' }));

    const items = device(RACK).details?.rack_items ?? [];
    expect(items).toEqual([expect.objectContaining({ kind: 'shelf', position: 1 })]);
    expect(useBuilderStore.getState().historyPast).toHaveLength(1);
  });

  it('moves the selection with the arrow keys, one unit or five with Shift', () => {
    setUp();
    act(() => useBuilderStore.getState().selectNode(SWITCH));
    fireEvent.keyDown(elevation(), { key: 'ArrowDown' });
    expect(slotOf(SWITCH)).toBe(1);
    fireEvent.keyDown(elevation(), { key: 'ArrowDown', shiftKey: true });
    expect(slotOf(SWITCH)).toBe(6);
    fireEvent.keyDown(elevation(), { key: 'ArrowUp' });
    expect(slotOf(SWITCH)).toBe(5);
    expect(useBuilderStore.getState().historyPast).toHaveLength(3);
    // Delete takes it out of the rack, not off the canvas.
    fireEvent.keyDown(elevation(), { key: 'Delete' });
    expect(device(SWITCH).parent_id).toBeUndefined();
  });

  it('writes nothing while a proposal is reviewed', () => {
    setUp();
    act(() => useBuilderStore.setState({ proposalPreview: {} as ProposalPreviewState, selectedNodeId: SWITCH }));
    expect(screen.getByText(/A proposal is being reviewed/)).toBeInTheDocument();

    const before = useBuilderStore.getState().hardwareNodes;
    fireEvent.keyDown(elevation(), { key: 'ArrowDown' });
    fireEvent.keyDown(elevation(), { key: 'Delete' });
    const panel = screen.getByRole('button', { name: 'Core switch, U12, front' });
    drag(panel, { clientX: AREA.left + 200, clientY: AREA.top + 30 }, { clientX: 500, clientY: TRAY.top + 50 });
    fireEvent.click(screen.getByRole('button', { name: /Spare server/ }));
    expect(useBuilderStore.getState().hardwareNodes).toBe(before);
    expect(screen.getByRole('button', { name: 'Take out' })).toBeDisabled();
  });

  it('offers the switch on a classic rack instead of the elevation', () => {
    setUp({ rack_style: 'classic' });
    expect(screen.getByText('Main rack still uses the classic view. Switch it to the new rack view to edit it here.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Switch to the new view' })).toBeEnabled();
    expect(screen.queryByRole('region', { name: /Elevation/ })).toBeNull();
  });
});
