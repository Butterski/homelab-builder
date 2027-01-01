import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createEvent, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { toast } from 'sonner';

vi.mock('@/features/builder/api/builds', () => ({ buildApi: {} }));
vi.mock('@/features/builder/api/proposals', () => ({ proposalApi: {} }));

import type { HardwareNode } from '@/types';
import { useBuilderStore, type ProposalPreviewState } from '@/features/builder/store/builder-store';
import { useRackView } from '@/features/builder/store/rack-view';
import { useLibraryPanel } from '@/features/builder/store/library-panel';
import { noteLibraryDrag } from '@/features/builder/lib/rack/library-drag';
import {
  RACK_EQUIPMENT_PX,
  RACK_HEADER_PX,
  RACK_UNIT_PX,
  elevationWidth,
  equipmentLeft,
  faceLeft,
  mountOf,
  unitTop,
} from '@/features/builder/lib/rack/geometry';
import { RackViewHost } from './rack-view-pane';

const RACK = 'aaaaaaaa-0000-4000-8000-000000000001';
const SWITCH = 'aaaaaaaa-0000-4000-8000-000000000002';
const SERVER = 'aaaaaaaa-0000-4000-8000-000000000003';
const OOB = 'aaaaaaaa-0000-4000-8000-000000000004';
const NAS = 'aaaaaaaa-0000-4000-8000-000000000005';
const MINI = 'aaaaaaaa-0000-4000-8000-000000000006';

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

const mounted = (id: string, type: HardwareNode['type'], name: string, details: HardwareNode['details']): HardwareNode => ({
  id,
  type,
  name,
  x: 0,
  y: 0,
  parent_id: RACK,
  details,
});

function setUp(rackDetails?: HardwareNode['details'], more: HardwareNode[] = []) {
  useBuilderStore.getState().clearCurrentBuild();
  useBuilderStore.setState({ currentBuildId: 'b1', currentRevision: 1, buildStatus: 'ready' });
  const store = useBuilderStore.getState();
  store.addHardware(rack(rackDetails));
  store.addHardware(mounted(SWITCH, 'switch', 'Core switch', { rack_position: 0 }));
  store.addHardware({ id: SERVER, type: 'server_v2', name: 'Spare server', x: 600, y: 0, details: {} });
  for (const node of more) store.addHardware(node);
  useBuilderStore.setState({ historyPast: [], historyFuture: [] });
  useRackView.setState({ rackId: RACK });
  // My inventory is empty and never fetched.
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  client.setQueryData(['inventory'], { items: [], limit: 0 });
  return render(
    <QueryClientProvider client={client}>
      <RackViewHost />
    </QueryClientProvider>,
  );
}

const device = (id: string) => useBuilderStore.getState().hardwareNodes.find(node => node.id === id)!;
const slotOf = (id: string) => mountOf(device(id).type, device(id).details).slot;
const elevation = () => screen.getByRole('region', { name: 'Elevation of Main rack' });

/** The pointer over the rack card point `point`, at `zoom`, with one face drawn from `cropX` (y below the header). */
const clientAt = (point: { x: number; y: number }, zoom: number, cropX = 0) => ({
  clientX: AREA.left + (point.x - cropX) * zoom,
  clientY: AREA.top + (point.y - RACK_HEADER_PX) * zoom,
});
const middleOf = (face: 'front' | 'rear', faces: ('front' | 'rear')[]) =>
  equipmentLeft({ width: 19 }, faces, face) + RACK_EQUIPMENT_PX[19] / 2;
const actualSize = () => fireEvent.click(screen.getByRole('button', { name: /set to 100%/ }));

function drag(element: Element, from: { clientX: number; clientY: number }, to: { clientX: number; clientY: number }) {
  fireEvent.pointerDown(element, { button: 0, pointerId: 1, ...from });
  fireEvent.pointerMove(window, { pointerId: 1, clientX: from.clientX + 10, clientY: from.clientY + 10 });
  fireEvent.pointerMove(window, { pointerId: 1, ...to });
  fireEvent.pointerUp(window, { pointerId: 1, ...to });
}

beforeEach(() => {
  localStorage.clear();
  useRackView.setState({ choices: {} });
  useLibraryPanel.setState({ minimized: false, makingRoom: false });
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
  it('opens on a rack and closes with its button, Escape, and R', async () => {
    setUp();
    expect(elevation()).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Core switch, U12, front' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Close the rack view' }));
    expect(useRackView.getState().rackId).toBeNull();
    expect(screen.queryByRole('region', { name: /Elevation/ })).toBeNull();

    // The shortcut opens the rack of the selected device.
    act(() => useBuilderStore.getState().selectNode(SWITCH));
    // Not with a modifier: Ctrl+Shift+R stays the browser's.
    fireEvent.keyDown(window, { key: 'R', code: 'KeyR', ctrlKey: true, shiftKey: true });
    expect(useRackView.getState().rackId).toBeNull();
    fireEvent.keyDown(window, { key: 'r', code: 'KeyR' });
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
    // Beside the rack, on the canvas, clear of it.
    expect(out.x).toBeGreaterThanOrEqual(elevationWidth(19));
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

  it('folds the library while the canvas is too narrow for it and the properties panel, and gives it back on close', () => {
    // The window (1024 px) is the room: the pane takes 512, leaving the canvas 512 px.
    setUp();
    expect(useLibraryPanel.getState()).toMatchObject({ minimized: false, makingRoom: true });

    // Unfolded by its owner, it stays unfolded while the pane is open.
    act(() => useLibraryPanel.getState().setMinimized(false));
    fireEvent.keyDown(screen.getByRole('separator', { name: 'Resize the rack view' }), { key: 'ArrowRight' });
    expect(useLibraryPanel.getState().makingRoom).toBe(false);

    act(() => useLibraryPanel.setState({ minimized: false, makingRoom: true }));
    fireEvent.click(screen.getByRole('button', { name: 'Close the rack view' }));
    expect(useLibraryPanel.getState()).toMatchObject({ minimized: false, makingRoom: false });

    // An owner who had folded it finds it folded again.
    act(() => useLibraryPanel.getState().setMinimized(true));
    act(() => useRackView.getState().open(RACK));
    fireEvent.click(screen.getByRole('button', { name: 'Close the rack view' }));
    expect(useLibraryPanel.getState()).toMatchObject({ minimized: true, makingRoom: false });
  });

  it('leaves the library alone when the canvas has room for both panels', () => {
    vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(1800);
    setUp();
    expect(useLibraryPanel.getState().makingRoom).toBe(false);
  });

  it('keeps a rear device at the rear: picking it shows the rear, and a drag of one unit stays there', () => {
    setUp({}, [mounted(OOB, 'switch', 'OOB switch', { rack_position: 3, rack_face: 'rear' })]);
    // The pane has no width here: only the front fits.
    expect(screen.queryByRole('button', { name: /OOB switch/ })).toBeNull();
    act(() => useBuilderStore.getState().selectNode(OOB));
    const panel = screen.getByRole('button', { name: 'OOB switch, U9, rear' });
    expect(screen.queryByRole('button', { name: /Core switch/ })).toBeNull();
    actualSize();

    const faces: ('front' | 'rear')[] = ['front', 'rear'];
    const cropX = faceLeft({ width: 19 }, faces, 'rear');
    const x = middleOf('rear', faces);
    drag(panel, clientAt({ x, y: unitTop(3) + 10 }, 1, cropX), clientAt({ x, y: unitTop(4) + 10 }, 1, cropX));
    expect(slotOf(OOB)).toBe(4);
    expect(device(OOB).details?.rack_face).toBe('rear');
  });

  it('moves nothing on a wobbly click on the name of a 2U device', () => {
    setUp({}, [mounted(NAS, 'nas', 'NAS', { rack_position: 4 })]);
    actualSize();
    const panel = screen.getByRole('button', { name: 'NAS, U7–U8, front' });
    const at = clientAt({ x: middleOf('front', ['front']), y: unitTop(4) + 8 }, 1);
    fireEvent.pointerDown(panel, { button: 0, pointerId: 1, ...at });
    fireEvent.pointerMove(window, { pointerId: 1, clientX: at.clientX + 5, clientY: at.clientY + 3 });
    fireEvent.pointerUp(window, { pointerId: 1, clientX: at.clientX + 5, clientY: at.clientY + 3 });
    expect(slotOf(NAS)).toBe(4);
    expect(useBuilderStore.getState().historyPast).toHaveLength(0);
  });

  it('lets go of a drag on Escape, and the view stays open', () => {
    setUp();
    actualSize();
    const panel = screen.getByRole('button', { name: 'Core switch, U12, front' });
    const x = middleOf('front', ['front']);
    fireEvent.pointerDown(panel, { button: 0, pointerId: 1, ...clientAt({ x, y: unitTop(0) + 18 }, 1) });
    fireEvent.pointerMove(window, { pointerId: 1, ...clientAt({ x, y: unitTop(6) + 18 }, 1) });
    fireEvent.keyDown(elevation(), { key: 'Escape' });
    fireEvent.pointerUp(window, { pointerId: 1, ...clientAt({ x, y: unitTop(6) + 18 }, 1) });
    expect(slotOf(SWITCH)).toBe(0);
    expect(useRackView.getState().rackId).toBe(RACK);
  });

  it('mounts a device dropped from the library where the preview shows it', () => {
    setUp();
    actualSize();
    noteLibraryDrag({ kind: 'device', type: 'switch' });
    const scroller = elevation().parentElement!;
    const at = clientAt({ x: middleOf('front', ['front']), y: unitTop(6) + 18 }, 1);
    // jsdom has no DragEvent: the pointer's place is set on a plain event.
    const dragEvent = (kind: 'dragOver' | 'drop', getData: (type: string) => string) => {
      const event = createEvent[kind](scroller, { dataTransfer: { dropEffect: 'none', getData } });
      Object.defineProperties(event, { clientX: { value: at.clientX }, clientY: { value: at.clientY } });
      fireEvent(scroller, event);
    };
    dragEvent('dragOver', () => '');
    expect(screen.getByText('U6')).toBeInTheDocument();
    dragEvent('drop', type => (type === 'application/reactflow' ? 'switch' : ''));
    const added = useBuilderStore.getState().hardwareNodes.find(node => node.type === 'switch' && node.id !== SWITCH);
    expect(added).toMatchObject({ parent_id: RACK });
    expect(mountOf('switch', added!.details).slot).toBe(6);
    expect(useBuilderStore.getState().selectedNodeId).toBe(added!.id);
  });

  it('offers "+" on a free half beside a half-width device and adds there', async () => {
    setUp({}, [mounted(MINI, 'minipc', 'Mini 1', { rack_position: 2, rack_half: 'left' })]);
    const user = userEvent.setup();
    elevation().focus();
    await user.keyboard('{ArrowDown}{ArrowDown}{ArrowDown}{ArrowRight}{Enter}');
    await user.click(await screen.findByRole('menuitem', { name: 'Blanking panel' }));
    expect(device(RACK).details?.rack_items).toEqual([expect.objectContaining({ kind: 'blank', position: 2, half: 'right' })]);
  });

  it('says where a device added at a unit went when it is taller', async () => {
    const info = vi.spyOn(toast, 'info');
    setUp();
    const user = userEvent.setup();
    elevation().focus();
    await user.keyboard('{ArrowDown}{ArrowDown}{Enter}');
    await user.click(await screen.findByRole('menuitem', { name: /^NAS/ }));
    const nas = useBuilderStore.getState().hardwareNodes.find(node => node.type === 'nas')!;
    expect(mountOf('nas', nas.details).slot).toBe(1);
    expect(info).toHaveBeenCalledWith('New NAS is 2U: put at U10–U11.');
  });

  it('puts a tray chip on the free unit clicked next', () => {
    setUp();
    actualSize();
    const chip = within(screen.getByRole('group', { name: 'Tray' })).getByRole('button', { name: /Spare server/ });
    fireEvent.pointerDown(chip, { button: 0, pointerId: 1, clientX: 10, clientY: TRAY.top + 10 });
    fireEvent.pointerUp(window, { pointerId: 1, clientX: 10, clientY: TRAY.top + 10 });
    expect(chip).toHaveAttribute('aria-pressed', 'true');

    const at = clientAt({ x: middleOf('front', ['front']), y: unitTop(5) + 18 }, 1);
    fireEvent.pointerMove(elevation(), at);
    fireEvent.pointerDown(elevation(), { button: 0, ...at });
    expect(device(SERVER).parent_id).toBe(RACK);
    expect(mountOf('server_v2', device(SERVER).details).slot).toBe(5);
    expect(useBuilderStore.getState().historyPast).toHaveLength(1);
  });

  it('by finger: a tapped chip goes to the unit tapped next, and the tray keeps its tab', () => {
    setUp();
    act(() =>
      useBuilderStore.setState({
        edges: [{ id: 'e1', source: SWITCH, sourceHandle: 'eth1', target: SERVER, targetHandle: 'target-0', data: { connection_type: 'ethernet' } }],
      }),
    );
    actualSize();
    const chip = within(screen.getByRole('group', { name: 'Tray' })).getByRole('button', { name: /Spare server/ });
    fireEvent.pointerDown(chip, { button: 0, pointerId: 3, pointerType: 'touch', clientX: 10, clientY: TRAY.top + 10 });
    fireEvent.pointerUp(window, { pointerId: 3, pointerType: 'touch', clientX: 10, clientY: TRAY.top + 10 });
    expect(screen.getByRole('group', { name: 'Placing' })).toHaveTextContent('Tap a free unit to put Spare server there.');

    // A finger has no hover: the unit comes from the tap itself.
    const at = clientAt({ x: middleOf('front', ['front']), y: unitTop(5) + 18 }, 1);
    fireEvent.pointerDown(elevation(), { button: 0, pointerId: 4, pointerType: 'touch', ...at });
    fireEvent.click(elevation(), at);
    expect(device(SERVER).parent_id).toBe(RACK);
    expect(slotOf(SERVER)).toBe(5);
    // The placed server is selected, but the foot stays on the tray's tab.
    expect(useBuilderStore.getState().selectedNodeId).toBe(SERVER);
    expect(screen.getByRole('tab', { name: /^Not in a rack/ })).toHaveAttribute('aria-selected', 'true');
  });

  it('by finger: a tap on a taken unit says so, a tap on a free unit with nothing armed shows its "+"', () => {
    const error = vi.spyOn(toast, 'error').mockImplementation(() => 'id');
    setUp();
    actualSize();
    const x = middleOf('front', ['front']);
    const free = clientAt({ x, y: unitTop(4) + 18 }, 1);
    fireEvent.pointerDown(elevation(), { button: 0, pointerId: 5, pointerType: 'touch', ...free });
    fireEvent.pointerLeave(elevation(), { pointerId: 5, pointerType: 'touch' });
    fireEvent.click(elevation(), free);
    expect(screen.getByRole('button', { name: /^Add at U8, front/ })).toBeInTheDocument();

    const chip = within(screen.getByRole('group', { name: 'Tray' })).getByRole('button', { name: /Spare server/ });
    fireEvent.pointerDown(chip, { button: 0, pointerId: 6, pointerType: 'touch', clientX: 10, clientY: TRAY.top + 10 });
    fireEvent.pointerUp(window, { pointerId: 6, pointerType: 'touch', clientX: 10, clientY: TRAY.top + 10 });
    const taken = clientAt({ x, y: unitTop(0) + 18 }, 1);
    fireEvent.pointerDown(elevation(), { button: 0, pointerId: 7, pointerType: 'touch', ...taken });
    fireEvent.click(elevation(), taken);
    expect(device(SERVER).parent_id).toBeUndefined();
    expect(error).toHaveBeenCalledWith('U12 is taken by Core switch: choose a free unit.');
  });

  it('from the keyboard: an armed chip starts the cursor where it fits and says how to move it', async () => {
    const user = userEvent.setup();
    setUp();
    const chip = within(screen.getByRole('group', { name: 'Tray' })).getByRole('button', { name: /Spare server/ });
    chip.focus();
    await user.keyboard('{Enter}');
    expect(screen.getByRole('group', { name: 'Placing' })).toHaveTextContent('Use the arrow keys, then Enter, to put Spare server on a free unit.');
    elevation().focus();
    await user.keyboard('{Enter}');
    // The first unit where the 2U server fits is right under the switch.
    expect(device(SERVER).parent_id).toBe(RACK);
    expect(slotOf(SERVER)).toBe(1);
  });

  it('from the keyboard: an autosave does not send the cursor back to its start', async () => {
    const user = userEvent.setup();
    setUp();
    const chip = within(screen.getByRole('group', { name: 'Tray' })).getByRole('button', { name: /Spare server/ });
    chip.focus();
    await user.keyboard('{Enter}');
    elevation().focus();
    await user.keyboard('{ArrowDown}{ArrowDown}{ArrowDown}');
    // What an autosave does: the same devices, in a new array of new objects.
    act(() => useBuilderStore.setState(state => ({ hardwareNodes: state.hardwareNodes.map(node => ({ ...node })) })));
    await user.keyboard('{Enter}');
    expect(device(SERVER).parent_id).toBe(RACK);
    expect(slotOf(SERVER)).toBe(4);
  });

  it('with a chip armed, a click on a panel says what takes the unit and keeps the chip', () => {
    const error = vi.spyOn(toast, 'error').mockImplementation(() => 'id');
    setUp();
    actualSize();
    const chip = within(screen.getByRole('group', { name: 'Tray' })).getByRole('button', { name: /Spare server/ });
    fireEvent.pointerDown(chip, { button: 0, pointerId: 1, clientX: 10, clientY: TRAY.top + 10 });
    fireEvent.pointerUp(window, { pointerId: 1, clientX: 10, clientY: TRAY.top + 10 });
    const panel = screen.getByRole('button', { name: 'Core switch, U12, front' });
    const at = clientAt({ x: middleOf('front', ['front']), y: unitTop(0) + 18 }, 1);
    fireEvent.pointerDown(panel, { button: 0, pointerId: 2, ...at });
    fireEvent.pointerUp(window, { pointerId: 2, ...at });
    expect(error).toHaveBeenCalledWith('U12 is taken by Core switch: choose a free unit.');
    expect(useBuilderStore.getState().selectedNodeId).toBeNull();
    expect(device(SERVER).parent_id).toBeUndefined();
    expect(chip).toHaveAttribute('aria-pressed', 'true');
  });

  it('keeps a chip armed when its placement is refused', () => {
    const error = vi.spyOn(toast, 'error').mockImplementation(() => 'id');
    // A 2U server and one free unit: there is no room for it.
    setUp({ rack_size: 2 });
    actualSize();
    const chip = within(screen.getByRole('group', { name: 'Tray' })).getByRole('button', { name: /Spare server/ });
    fireEvent.pointerDown(chip, { button: 0, pointerId: 1, clientX: 10, clientY: TRAY.top + 10 });
    fireEvent.pointerUp(window, { pointerId: 1, clientX: 10, clientY: TRAY.top + 10 });
    const at = clientAt({ x: middleOf('front', ['front']), y: unitTop(1) + 18 }, 1);
    fireEvent.pointerMove(elevation(), at);
    fireEvent.pointerDown(elevation(), { button: 0, ...at });
    expect(error).toHaveBeenCalledTimes(1);
    expect(device(SERVER).parent_id).toBeUndefined();
    expect(chip).toHaveAttribute('aria-pressed', 'true');
  });

  it('gives focus back to "…" when its menu closes', async () => {
    const user = userEvent.setup();
    setUp();
    act(() => useBuilderStore.getState().selectNode(SWITCH));
    const more = screen.getByRole('button', { name: 'More actions' });
    more.focus();
    await user.keyboard('{Enter}');
    expect(await screen.findByRole('menuitem', { name: 'Half width' })).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(more).toHaveFocus();
  });

  it('scrolls on a finger swipe over a device and picks it up only after a hold', () => {
    vi.useFakeTimers();
    try {
      setUp();
      actualSize();
      const panel = screen.getByRole('button', { name: 'Core switch, U12, front' });
      const x = middleOf('front', ['front']);
      const from = clientAt({ x, y: unitTop(0) + 18 }, 1);
      const to = clientAt({ x, y: unitTop(5) + 18 }, 1);
      // A swipe: the finger moves at once; the browser scrolls and cancels the pointer.
      fireEvent.pointerDown(panel, { button: 0, pointerId: 7, pointerType: 'touch', ...from });
      fireEvent.pointerMove(window, { pointerId: 7, pointerType: 'touch', clientX: from.clientX, clientY: from.clientY + 150 });
      fireEvent.pointerCancel(window, { pointerId: 7, pointerType: 'touch' });
      act(() => vi.advanceTimersByTime(1000));
      expect(slotOf(SWITCH)).toBe(0);
      expect(useBuilderStore.getState().historyPast).toHaveLength(0);

      // A hold, then a move: it is picked up and dropped where the finger lifts.
      fireEvent.pointerDown(panel, { button: 0, pointerId: 8, pointerType: 'touch', ...from });
      act(() => vi.advanceTimersByTime(450));
      fireEvent.pointerMove(window, { pointerId: 8, pointerType: 'touch', ...to });
      fireEvent.pointerUp(window, { pointerId: 8, pointerType: 'touch', ...to });
      expect(slotOf(SWITCH)).toBe(5);
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps a half-width device in its half when grabbed at its inner edge and slipped a little', () => {
    setUp({}, [mounted(MINI, 'minipc', 'Mini 1', { rack_position: 3, rack_half: 'left' })]);
    actualSize();
    const panel = screen.getByRole('button', { name: 'Mini 1, U9, front, left half' });
    const inner = middleOf('front', ['front']) - 3;
    const at = clientAt({ x: inner, y: unitTop(3) + 10 }, 1);
    fireEvent.pointerDown(panel, { button: 0, pointerId: 1, ...at });
    fireEvent.pointerMove(window, { pointerId: 1, clientX: at.clientX + 6, clientY: at.clientY });
    fireEvent.pointerUp(window, { pointerId: 1, clientX: at.clientX + 6, clientY: at.clientY });
    expect(device(MINI).details?.rack_half).toBe('left');
    expect(useBuilderStore.getState().historyPast).toHaveLength(0);
  });

  it('lists the selected device cables and groups those that leave the rack into one label per side', () => {
    setUp();
    act(() =>
      useBuilderStore.setState({
        edges: [1, 2, 3].map(n => ({
          id: `e${n}`,
          source: SWITCH,
          sourceHandle: `eth${n}`,
          target: SERVER,
          targetHandle: 'target-0',
          data: { connection_type: 'ethernet' },
        })),
      }),
    );
    act(() => useBuilderStore.getState().selectNode(SWITCH));
    // Selecting it shows its cables in the tray's own tab: the tray keeps its height.
    expect(screen.getByRole('tab', { name: 'Cables (3)' })).toHaveAttribute('aria-selected', 'true');
    const list = screen.getByRole('list', { name: 'Cables of the selected device' });
    const rows = within(list).getAllByRole('listitem');
    expect(rows.map(row => row.textContent)).toEqual([
      expect.stringMatching(/^eth1 → Spare server/),
      expect.stringMatching(/^eth2 → Spare server/),
      expect.stringMatching(/^eth3 → Spare server/),
    ]);
    // The server stands right of the rack: one label on that side for all three.
    expect(screen.getAllByText('3 cables → Spare server')).toHaveLength(1);

    // One Tab stop; the arrow keys move between the rows.
    expect(rows.map(row => row.tabIndex)).toEqual([0, -1, -1]);
    act(() => rows[0].focus());
    fireEvent.keyDown(rows[0], { key: 'ArrowDown' });
    expect(document.activeElement).toBe(rows[1]);
    expect(rows.map(row => row.tabIndex)).toEqual([-1, 0, -1]);
    fireEvent.keyDown(rows[1], { key: 'End' });
    expect(document.activeElement).toBe(rows[2]);

    // Cleared, the tray shows the tab it showed before.
    act(() => useBuilderStore.getState().selectNode(null));
    expect(screen.getByRole('tab', { name: 'Not in a rack (1)' })).toHaveAttribute('aria-selected', 'true');
  });

  it('names a device with its units, face and address', () => {
    setUp({}, [{ ...mounted(NAS, 'nas', 'Proxmox 1', { rack_position: 4 }), ip: '192.168.1.151' }]);
    // The visible text first: the name, then the address shown on the panel.
    expect(screen.getByRole('button', { name: 'Proxmox 1, 192.168.1.151, U7–U8, front' })).toBeInTheDocument();
  });

  it('opens a rack again at the zoom chosen for it before', () => {
    setUp();
    actualSize();
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
    fireEvent.click(screen.getByRole('button', { name: 'Close the rack view' }));
    act(() => useRackView.getState().open(RACK));
    expect(screen.getByRole('button', { name: /Zoom 125%/ })).toBeInTheDocument();
  });

  it('offers the redraw on a classic rack instead of the elevation', () => {
    setUp({ rack_style: 'classic' });
    expect(screen.getByText('Main rack is a classic rack. Redraw it to scale to edit it here.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Redraw to scale' })).toBeEnabled();
    expect(screen.queryByRole('region', { name: /Elevation/ })).toBeNull();
  });
});
