/**
 * Racks in the builder store: mounting, moving and taking out devices, rack
 * settings, accessories and copies, each one undo step and none during a
 * review; and what a load does to devices without units or on the same units.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../api/builds', () => ({
  buildApi: {
    updateTopology: vi.fn(),
    get: vi.fn(),
    validateNetwork: vi.fn(),
  },
}));

vi.mock('../api/proposals', () => ({
  proposalApi: {
    apply: vi.fn(),
    get: vi.fn(),
    reject: vi.fn(),
    syncState: vi.fn(),
  },
}));

const toast = vi.hoisted(() => vi.fn());
vi.mock('sonner', () => ({ toast }));

import { useBuilderStore, type ProposalPreviewState } from './builder-store';
import { buildApi, type Build, type BuildNode } from '../api/builds';
import { dropTarget } from '../lib/rack/drop';
import { setDownBeside } from '../lib/rack/canvas';
import { estimateNodeSize } from '../lib/layout/from-flow';
import { rackCanvas } from '../lib/rack/view';
import { mountRect, rackBox, rackSpecOf, unitNumber, type RackFace } from '../lib/rack/geometry';
import { mountOf } from '../lib/rack/geometry';

const RACK = 'rack-1';
const SERVER = 'server-1';
const SWITCH = 'switch-1';
const PC = 'pc-1';
const UPS = 'ups-1';

function rackBuild(extra: BuildNode[] = []): Build {
  return {
    id: 'build-1',
    user_id: 'user-1',
    name: 'Lab',
    revision: 1,
    settings: {},
    created_at: '2026-12-01T10:00:00Z',
    updated_at: '2026-12-01T10:00:00Z',
    nodes: [
      { id: RACK, type: 'rack', name: 'Main rack', x: 100, y: 100, details: { rack_size: 12 } },
      // Stored x/y of mounted devices are ignored.
      { id: SERVER, type: 'server_v2', name: 'Server', x: 999, y: 999, parent_id: RACK, details: { rack_position: 0, inventory_item_id: 'item-1' } },
      { id: SWITCH, type: 'switch', name: 'Switch', x: 0, y: 0, parent_id: RACK, details: { rack_position: 2, ports: 8 } },
      { id: PC, type: 'pc', name: 'PC', x: 800, y: 120, details: {} },
      ...extra,
    ],
    edges: [],
  };
}

function open(build: Build = rackBuild()) {
  const store = useBuilderStore.getState();
  store.clearCurrentBuild();
  store.setCurrentBuildId(build.id);
  store.loadBuild(build.id, build.name, build);
}

const device = (id: string) => useBuilderStore.getState().hardwareNodes.find(node => node.id === id)!;
const flowNode = (id: string) => useBuilderStore.getState().nodes.find(node => node.id === id)!;
const slotOf = (id: string) => mountOf(device(id).type, device(id).details).slot;

/** Where a mounted device must stand: exactly on its units. */
function expectOnItsUnits(id: string) {
  const rack = device(RACK);
  const spec = rackSpecOf(rack.details);
  const faces = flowNode(RACK).data.rackFaces as RackFace[];
  const rect = mountRect(spec, faces, mountOf(device(id).type, device(id).details))!;
  expect(flowNode(id).position).toEqual({ x: rect.x, y: rect.y });
  expect(device(id)).toMatchObject({ x: rect.x, y: rect.y });
  expect(flowNode(id).parentId).toBe(RACK);
  expect(flowNode(id)).not.toHaveProperty('extent');
}

beforeEach(() => open());

describe('loading a build with racks', () => {
  it('gives devices without units the first free ones, and stays saved', () => {
    open(rackBuild([{ id: UPS, type: 'ups', name: 'UPS', x: 0, y: 0, parent_id: RACK, details: {} }]));
    // A UPS goes in from the bottom.
    expect(slotOf(UPS)).toBe(10);
    expectOnItsUnits(UPS);
    expectOnItsUnits(SERVER);
    expect(useBuilderStore.getState().hasUnsavedChanges()).toBe(false);
    expect(useBuilderStore.getState().saveState).toBe('saved');
  });

  it('moves devices that take the same units apart, and lets autosave save that', () => {
    open(rackBuild([{ id: 'nas-1', type: 'nas', name: 'NAS', x: 0, y: 0, parent_id: RACK, details: { rack_position: 1 } }]));
    // The server keeps U11–U12; the NAS takes the nearest free units on its face.
    expect(slotOf(SERVER)).toBe(0);
    expect(slotOf('nas-1')).toBe(3);
    expectOnItsUnits('nas-1');
    expect(useBuilderStore.getState().hasUnsavedChanges()).toBe(true);
  });

  it('takes out what fits nowhere, beside the rack', () => {
    const full = rackBuild([{ id: 'big', type: 'server_v2', name: 'Big', x: 0, y: 0, parent_id: RACK, details: { rack_position: 0, rack_units: 11 } }]);
    open(full);
    expect(device('big').parent_id).toBeUndefined();
    expect(flowNode('big').parentId).toBeUndefined();
    expect(device('big').x).toBeGreaterThan(100 + rackBox(rackSpecOf({ rack_size: 12 }), ['front']).width);
    expect(useBuilderStore.getState().hasUnsavedChanges()).toBe(true);
  });

  it('takes a VPS out of a rack, and lets autosave save that', () => {
    open(rackBuild([{ id: 'vps-1', type: 'vps', name: 'VPS', x: 0, y: 0, parent_id: RACK, details: { rack_position: 5 } }]));
    expect(device('vps-1').parent_id).toBeUndefined();
    expect(flowNode('vps-1').parentId).toBeUndefined();
    expect(useBuilderStore.getState().hasUnsavedChanges()).toBe(true);
  });

  it('draws the rack to scale, before its devices', () => {
    const { nodes } = useBuilderStore.getState();
    expect(flowNode(RACK).style).toEqual(rackBox(rackSpecOf({ rack_size: 12 }), ['front']));
    expect(nodes.findIndex(node => node.id === RACK)).toBeLessThan(nodes.findIndex(node => node.id === SERVER));
  });
});

describe('mounting, moving and taking out', () => {
  it('mounts a free device at a place, as one undo step', () => {
    const steps = useBuilderStore.getState().historyPast.length;
    const error = useBuilderStore
      .getState()
      .mountDevice(PC, RACK, { face: 'front', slot: 4, half: null, side: null, units: 4 }, { from: { x: 800, y: 120 } });
    expect(error).toBeNull();
    expect(slotOf(PC)).toBe(4);
    expectOnItsUnits(PC);
    const { nodes, historyPast } = useBuilderStore.getState();
    expect(nodes.findIndex(node => node.id === RACK)).toBeLessThan(nodes.findIndex(node => node.id === PC));
    expect(historyPast).toHaveLength(steps + 1);

    useBuilderStore.getState().undo();
    expect(device(PC).parent_id).toBeUndefined();
    expect(flowNode(PC).position).toEqual({ x: 800, y: 120 });
  });

  it('refuses units that are taken, naming what is there', () => {
    const before = useBuilderStore.getState().hardwareNodes;
    const error = useBuilderStore.getState().mountDevice(PC, RACK, { face: 'front', slot: 1, half: null, side: null, units: 4 });
    expect(error).toBe('U8–U11 is taken by Server and Switch');
    expect(useBuilderStore.getState().hardwareNodes).toBe(before);
  });

  it('refuses a device taller than the rack, in the preview and on mount', () => {
    // The server and the switch go out of the way first.
    useBuilderStore.getState().unmountDevice(SERVER, { x: 500, y: 0 });
    useBuilderStore.getState().unmountDevice(SWITCH, { x: 500, y: 200 });
    expect(useBuilderStore.getState().updateRack(RACK, { size: 3 })).toBeNull();
    const rack = device(RACK);
    const drop = dropTarget(rack, [], { x: 120, y: 80 }, { kind: 'device', type: 'pc', details: {} });
    expect(drop).toMatchObject({ fits: false, label: '4U does not fit in a 3U rack' });
    expect(useBuilderStore.getState().mountDevice(PC, RACK, { face: 'front', slot: 0, half: null, side: null, units: 3 })).toBe(
      '4U from there does not fit in a 3U rack',
    );
  });

  it('adds no undo step and keeps Redo when a panel is put back on its own units', () => {
    useBuilderStore.getState().moveInRack(SWITCH, 'down');
    useBuilderStore.getState().undo();
    const { historyPast, historyFuture } = useBuilderStore.getState();
    expect(useBuilderStore.getState().mountDevice(SWITCH, RACK, { face: 'front', slot: 2, half: null, side: null, units: 1 })).toBeNull();
    expect(useBuilderStore.getState().historyPast).toBe(historyPast);
    expect(useBuilderStore.getState().historyFuture).toBe(historyFuture);
  });

  it('keeps a rack move made while a save was on its way', async () => {
    let answer: (value: { build: Build }) => void = () => undefined;
    vi.mocked(buildApi.updateTopology).mockImplementationOnce(() => new Promise(resolve => (answer = resolve)));
    useBuilderStore.getState().updateHardware(PC, { name: 'Desk PC' });
    const saving = useBuilderStore.getState().reassignAllIPs();
    await vi.waitFor(() => expect(buildApi.updateTopology).toHaveBeenCalled());
    // The server's answer still has the switch on its old units.
    const served = rackBuild();
    useBuilderStore.getState().moveInRack(SWITCH, 'down');
    answer({ build: { ...served, revision: 2 } });
    await saving;
    expect(slotOf(SWITCH)).toBe(3);
    expectOnItsUnits(SWITCH);
  });

  it('moves a PDU between the units and a side channel to the nearest free place', () => {
    useBuilderStore.getState().addHardware({
      id: 'pdu-1', type: 'pdu', name: 'PDU', x: 0, y: 0, parent_id: RACK,
      details: { rack_mount: 'side', rack_side: 'right', rack_units: 12, rack_position: 0 },
    });
    useBuilderStore.getState().addHardware({
      id: 'pdu-2', type: 'pdu', name: 'PDU 2', x: 0, y: 0, parent_id: RACK,
      details: { rack_position: 5 },
    });
    // Into the side: the right channel is taken, the left one is free.
    expect(useBuilderStore.getState().updateMount('pdu-2', { atSide: true })).toBeNull();
    expect(device('pdu-2').details).toMatchObject({ rack_mount: 'side', rack_side: 'left', rack_units: 12, rack_position: 0 });
    // Back into the units: the top ones are taken, the nearest free ones are below them.
    expect(useBuilderStore.getState().updateMount('pdu-1', { atSide: false })).toBeNull();
    expect(device('pdu-1').details?.rack_mount).toBeUndefined();
    expect(slotOf('pdu-1')).toBe(3);
  });

  it('moves a mounted device by units to the next free ones', () => {
    expect(useBuilderStore.getState().moveInRack(SWITCH, 'up')).toBe('No free units above Switch');
    expect(useBuilderStore.getState().moveInRack(SWITCH, 'down')).toBeNull();
    expect(slotOf(SWITCH)).toBe(3);
    expectOnItsUnits(SWITCH);
    useBuilderStore.getState().undo();
    expect(slotOf(SWITCH)).toBe(2);
    expectOnItsUnits(SWITCH);
  });

  it('takes a device out where it was put down', () => {
    expect(useBuilderStore.getState().unmountDevice(SERVER, { x: 500, y: 40 })).toBeNull();
    expect(device(SERVER)).toMatchObject({ x: 500, y: 40, parent_id: undefined });
    expect(device(SERVER).details?.rack_position).toBeUndefined();
    expect(flowNode(SERVER).parentId).toBeUndefined();
    expect(flowNode(SERVER).position).toEqual({ x: 500, y: 40 });
    useBuilderStore.getState().undo();
    expectOnItsUnits(SERVER);
  });

  it('keeps the width of a half-width device taken out, so it goes back as half-width', () => {
    useBuilderStore.getState().addHardware({
      id: 'mini-1', type: 'minipc', name: 'Mini', x: 0, y: 0, parent_id: RACK,
      details: { rack_position: 5, rack_half: 'right', rack_face: 'rear' },
    });
    expect(useBuilderStore.getState().unmountDevice('mini-1', { x: 900, y: 600 })).toBeNull();
    expect(device('mini-1').details).toEqual({ rack_half: 'right' });
    const devices = useBuilderStore.getState().hardwareNodes.filter(node => node.parent_id === RACK);
    const rect = mountRect(rackSpecOf(device(RACK).details), ['front'], { slot: 6, units: 1, face: 'front', half: 'right', depth: 'half', side: null })!;
    const drop = dropTarget(device(RACK), devices, { x: rect.x + 20, y: rect.y + 10 }, { kind: 'device', type: 'minipc', details: device('mini-1').details });
    expect(drop).toMatchObject({ fits: true, half: 'right', units: 1 });
  });

  it('shows the rear once a device is mounted there', () => {
    expect(useBuilderStore.getState().updateMount(SWITCH, { face: 'rear' })).toBeNull();
    expect(flowNode(RACK).data.rackFaces).toEqual(['front', 'rear']);
    expect(flowNode(RACK).style).toEqual(rackBox(rackSpecOf({ rack_size: 12 }), ['front', 'rear']));
    expectOnItsUnits(SWITCH);
    // A full-depth server takes its units on both faces.
    expect(useBuilderStore.getState().updateMount(SWITCH, { slot: 0 })).toBe('U12 at the rear is taken by Server');
  });

  it('puts a copy of a mounted device on the nearest free units of its rack', () => {
    useBuilderStore.getState().duplicateHardware(SWITCH);
    const copy = useBuilderStore.getState().hardwareNodes.at(-1)!;
    expect(copy.parent_id).toBe(RACK);
    expect(slotOf(copy.id)).toBe(3);
    expectOnItsUnits(copy.id);
  });
});

describe('rack settings', () => {
  it('keeps every unit number when the size changes', () => {
    const spec = rackSpecOf(device(RACK).details);
    const before = unitNumber(spec, slotOf(SWITCH)!);
    expect(useBuilderStore.getState().updateRack(RACK, { size: 14 })).toBeNull();
    const after = rackSpecOf(device(RACK).details);
    expect(after.size).toBe(14);
    expect(unitNumber(after, slotOf(SWITCH)!)).toBe(before);
    expect(flowNode(RACK).style).toEqual(rackBox(after, ['front']));
    expectOnItsUnits(SWITCH);

    useBuilderStore.getState().undo();
    expect(rackSpecOf(device(RACK).details).size).toBe(12);
    expectOnItsUnits(SWITCH);
  });

  it('refuses a size that leaves something out, and changes nothing', () => {
    const steps = useBuilderStore.getState().historyPast.length;
    expect(useBuilderStore.getState().updateRack(RACK, { size: 4 })).toBe('Server would no longer fit in 4 units');
    expect(rackSpecOf(device(RACK).details).size).toBe(12);
    expect(useBuilderStore.getState().historyPast).toHaveLength(steps);
  });

  it('numbers from the top without moving anything', () => {
    const position = flowNode(SWITCH).position;
    expect(useBuilderStore.getState().updateRack(RACK, { numbering: 'top', width: 10 })).toBeNull();
    expect(device(RACK).details).toMatchObject({ rack_numbering: 'top', rack_width: 10 });
    expect(slotOf(SWITCH)).toBe(2);
    expect(flowNode(SWITCH).position.y).toBe(position.y);
    expectOnItsUnits(SWITCH);
  });

  it('copies a rack with its devices and accessories, under new ids and without inventory links', () => {
    useBuilderStore.getState().addRackItem(RACK, 'patch_panel');
    useBuilderStore.getState().duplicateHardware(RACK);
    const state = useBuilderStore.getState();
    const copy = state.hardwareNodes.find(node => node.type === 'rack' && node.id !== RACK)!;
    expect(copy.name).toBe('Main rack (copy)');
    const devices = state.hardwareNodes.filter(node => node.parent_id === copy.id);
    expect(devices.map(node => node.name).sort()).toEqual(['Server', 'Switch']);
    for (const node of devices) expect([SERVER, SWITCH]).not.toContain(node.id);
    expect(devices.find(node => node.name === 'Server')!.details?.inventory_item_id).toBeUndefined();
    expect(copy.details?.rack_items?.[0].id).not.toBe(device(RACK).details?.rack_items?.[0].id);
    expect(state.selectedNodeId).toBe(copy.id);
    state.undo();
    expect(useBuilderStore.getState().hardwareNodes.some(node => node.id === copy.id)).toBe(false);
  });
});

describe('accessories', () => {
  it('are added in the first free gap, changed, refused where taken and removed, each one undo step', () => {
    const store = useBuilderStore.getState;
    const steps = store().historyPast.length;
    expect(store().addRackItem(RACK, 'patch_panel', { ports: 48 })).toBeNull();
    const [item] = rackSpecOf(device(RACK).details).items;
    expect(item).toMatchObject({ kind: 'patch_panel', slot: 3, units: 1, ports: 48, label: 'Patch panel' });
    expect(store().selectedRackItem).toEqual({ rackId: RACK, itemId: item.id });

    expect(store().updateRackItem(RACK, item.id, { label: 'Keystones A' })).toBeNull();
    expect(rackSpecOf(device(RACK).details).items[0].label).toBe('Keystones A');
    expect(store().updateRackItem(RACK, item.id, { slot: 0 })).toBe('U12 is taken by Server');

    store().removeRackItem(RACK, item.id);
    expect(rackSpecOf(device(RACK).details).items).toEqual([]);
    expect(store().selectedRackItem).toBeNull();
    expect(store().historyPast).toHaveLength(steps + 3);

    store().undo();
    expect(rackSpecOf(device(RACK).details).items[0].label).toBe('Keystones A');
    store().undo();
    expect(rackSpecOf(device(RACK).details).items[0].label).toBe('Patch panel');
  });

  it('when picked, leave no node selected on the canvas, so Delete removes only the accessory', () => {
    useBuilderStore.setState(state => ({ nodes: state.nodes.map(node => (node.id === RACK ? { ...node, selected: true } : node)) }));
    useBuilderStore.getState().addRackItem(RACK, 'blank');
    const state = useBuilderStore.getState();
    expect(state.selectedNodeId).toBe(RACK);
    expect(state.selectedRackItem?.rackId).toBe(RACK);
    expect(state.nodes.some(node => node.selected)).toBe(false);
    // Selecting the rack itself keeps the accessory picked; another device does not.
    state.selectNode(RACK);
    expect(useBuilderStore.getState().selectedRackItem).not.toBeNull();
    useBuilderStore.getState().selectNode(PC);
    expect(useBuilderStore.getState().selectedRackItem).toBeNull();
  });

  it('mounts a device added with a rack but no units in the first free ones', () => {
    useBuilderStore.getState().addHardware({ id: 'ap-1', type: 'access_point', name: 'AP', x: 0, y: 0, parent_id: RACK, details: {} });
    expect(slotOf('ap-1')).toBe(3);
    expectOnItsUnits('ap-1');
  });

  it('is no longer picked once an undo takes it away', () => {
    useBuilderStore.getState().addRackItem(RACK, 'blank');
    expect(useBuilderStore.getState().selectedRackItem).not.toBeNull();
    useBuilderStore.getState().undo();
    expect(useBuilderStore.getState().selectedRackItem).toBeNull();
  });

  it('take units a device then cannot have, except a shelf, which devices stand on', () => {
    useBuilderStore.getState().addRackItem(RACK, 'blank', { slot: 4 });
    expect(useBuilderStore.getState().moveInRack(SWITCH, 'down')).toBeNull();
    expect(slotOf(SWITCH)).toBe(3);
    expect(useBuilderStore.getState().moveInRack(SWITCH, 'down')).toBeNull();
    expect(slotOf(SWITCH)).toBe(5);
    useBuilderStore.getState().addRackItem(RACK, 'shelf', { slot: 6 });
    expect(useBuilderStore.getState().moveInRack(SWITCH, 'down')).toBeNull();
    expect(slotOf(SWITCH)).toBe(6);
  });
});

/** Every two cards standing on their own that overlap, by name. */
function overlapping(): string[] {
  const { nodes, hardwareNodes } = useBuilderStore.getState();
  const boxes = nodes
    .filter(node => !node.parentId)
    .map(node => {
      const own = hardwareNodes.find(entry => entry.id === node.id)!;
      const size = node.type === 'rack' ? (node.style as { width: number; height: number }) : estimateNodeSize(own);
      return { name: own.name, x: node.position.x, y: node.position.y, width: size.width, height: size.height };
    });
  const pairs: string[] = [];
  boxes.forEach((a, index) => {
    for (const b of boxes.slice(index + 1)) {
      if (a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height) {
        pairs.push(`${a.name} and ${b.name}`);
      }
    }
  });
  return pairs;
}

describe('room on the canvas', () => {
  const frontWidth = rackBox(rackSpecOf({ rack_size: 12 }), ['front']).width;
  const twoRacks = () => {
    const build = rackBuild([
      { id: 'rack-2', type: 'rack', name: 'Rack B', x: 100 + frontWidth + 40, y: 100, details: { rack_size: 12 } },
      { id: 'pdu-1', type: 'pdu', name: 'PDU', x: 0, y: 0, parent_id: RACK, details: { rack_position: 6 } },
    ]);
    return { ...build, nodes: build.nodes?.filter(node => node.id !== PC) };
  };

  it('moves the rack beside just clear of a rack that grows a rear face, and only once', () => {
    open(twoRacks());
    const steps = useBuilderStore.getState().historyPast.length;
    // The PDU goes to the rear of rack A: the rear face would reach into rack B.
    expect(useBuilderStore.getState().updateMount('pdu-1', { face: 'rear' })).toBeNull();
    const wide = rackBox(rackSpecOf({ rack_size: 12 }), ['front', 'rear']).width;
    expect(flowNode('rack-2').position).toEqual({ x: 100 + wide + 24, y: 100 });
    expect(device('rack-2')).toMatchObject({ x: 100 + wide + 24, y: 100 });
    expect(overlapping()).toEqual([]);
    expect(useBuilderStore.getState().historyPast).toHaveLength(steps + 1);
    // Back to the front and to the rear again: rack B does not drift further.
    expect(useBuilderStore.getState().updateMount('pdu-1', { face: 'front' })).toBeNull();
    expect(useBuilderStore.getState().updateMount('pdu-1', { face: 'rear' })).toBeNull();
    expect(device('rack-2')).toMatchObject({ x: 100 + wide + 24, y: 100 });
    // Undoing the three edits puts rack B back where it stood.
    useBuilderStore.getState().undo();
    useBuilderStore.getState().undo();
    useBuilderStore.getState().undo();
    expect(device('rack-2')).toMatchObject({ x: 100 + frontWidth + 40, y: 100 });
  });

  it('pushes right what a rack that grew wider reaches, even where down would be shorter', () => {
    const height = rackBox(rackSpecOf({ rack_size: 12 }), ['front']).height;
    const build = twoRacks();
    // Rack B stands lower, overlapping rack A's band by its last 30 px only.
    open({
      ...build,
      nodes: build.nodes?.map(node => (node.id === 'rack-2' ? { ...node, y: 100 + height - 30 } : node)),
    });
    expect(useBuilderStore.getState().updateMount('pdu-1', { face: 'rear' })).toBeNull();
    const wide = rackBox(rackSpecOf({ rack_size: 12 }), ['front', 'rear']).width;
    expect(device('rack-2')).toMatchObject({ x: 100 + wide + 24, y: 100 + height - 30 });
    expect(overlapping()).toEqual([]);
  });

  it('sets three devices taken out side by side, clear of everything', () => {
    const build = rackBuild([
      { id: 'mini-1', type: 'minipc', name: 'Mini 1', x: 0, y: 0, parent_id: RACK, details: { rack_position: 4 } },
      // In the way of what is set down beside rack A.
      { id: 'rack-2', type: 'rack', name: 'Rack B', x: 100 + frontWidth + 300, y: 100, details: { rack_size: 6 } },
    ]);
    open({ ...build, nodes: build.nodes?.filter(node => node.id !== PC) });
    for (const id of [SERVER, SWITCH, 'mini-1']) {
      const { hardwareNodes } = useBuilderStore.getState();
      const rest = hardwareNodes.filter(node => node.id !== id);
      expect(useBuilderStore.getState().unmountDevice(id, setDownBeside(rest, device(RACK), 100 + device(id).y, device(id)))).toBeNull();
    }
    expect(overlapping()).toEqual([]);
    for (const id of [SERVER, SWITCH, 'mini-1']) expect(device(id).x).toBeGreaterThan(100 + frontWidth);
  });
});

describe('deleting a rack', () => {
  const said = () => toast.mock.calls.map(([message]) => message);
  beforeEach(() => toast.mockClear());

  it('says it took the devices in it, and Undo brings everything back in one step', () => {
    const steps = useBuilderStore.getState().historyPast.length;
    useBuilderStore.getState().removeHardware(RACK);
    expect(useBuilderStore.getState().hardwareNodes.map(node => node.id)).toEqual([PC]);
    expect(said()).toEqual(['Deleted Main rack and the 2 devices in it.']);
    expect(useBuilderStore.getState().historyPast).toHaveLength(steps + 1);
    const [, options] = toast.mock.calls[0] as [string, { action: { label: string; onClick: () => void } }];
    expect(options.action.label).toBe('Undo');
    options.action.onClick();
    expect(device(SERVER).parent_id).toBe(RACK);
    expectOnItsUnits(SWITCH);
  });

  it('says the same when the canvas deletes it, and counts the devices of every rack it deletes', () => {
    open(
      rackBuild([
        { id: 'rack-2', type: 'rack', name: 'Rack B', x: 1400, y: 100, details: { rack_size: 6 } },
        { id: 'nas-1', type: 'nas', name: 'NAS', x: 0, y: 0, parent_id: 'rack-2', details: {} },
      ]),
    );
    useBuilderStore.getState().onNodesChange([{ type: 'remove', id: RACK }]);
    expect(said()).toEqual(['Deleted Main rack and the 2 devices in it.']);
    useBuilderStore.getState().undo();
    toast.mockClear();
    useBuilderStore.getState().onNodesChange([
      { type: 'remove', id: RACK },
      { type: 'remove', id: 'rack-2' },
    ]);
    expect(said()).toEqual(['Deleted 2 racks and the 3 devices in them.']);
  });

  it('says nothing when the rack was empty, or for a device', () => {
    useBuilderStore.getState().removeHardware(SERVER);
    useBuilderStore.getState().removeHardware(SWITCH);
    useBuilderStore.getState().removeHardware(RACK);
    expect(toast).not.toHaveBeenCalled();
  });
});

describe('a 19-inch device and a 10-inch rack', () => {
  it('are refused together, in the preview and on mount', () => {
    open(
      rackBuild([
        { id: 'rack-10', type: 'rack', name: 'Cabin rack', x: 1400, y: 100, details: { rack_size: 9, rack_width: 10 } },
        { id: 'nas-1', type: 'nas', name: 'NAS', x: 1000, y: 900, details: { form_factor: '2U rack' } },
      ]),
    );
    const drop = dropTarget(device('rack-10'), [], { x: 120, y: 200 }, {
      kind: 'device',
      type: 'nas',
      details: device('nas-1').details,
      name: 'NAS',
    });
    expect(drop).toMatchObject({ fits: false, reason: 'NAS is 19-inch; Cabin rack is 10-inch.' });
    expect(useBuilderStore.getState().mountDevice('nas-1', 'rack-10', { face: 'front', slot: 0, half: null, side: null, units: 2 })).toBe(
      'NAS is 19-inch; Cabin rack is 10-inch',
    );
    expect(device('nas-1').parent_id).toBeUndefined();
  });
});

describe('a panel dragged on the canvas', () => {
  it('keeps its units while the pointer that holds it by its name wobbles', () => {
    const rack = device(RACK);
    const devices = useBuilderStore.getState().hardwareNodes.filter(node => node.parent_id === RACK);
    const panel = flowNode(SERVER);
    // Grabbed by its name, 10 px below the panel's top (as onNodeDragStart measures it).
    const grab = { x: panel.position.x + 60, y: panel.position.y + 10 };
    const anchorY = grab.y - panel.position.y;
    const thing = { kind: 'device' as const, type: device(SERVER).type, details: device(SERVER).details, id: SERVER };
    for (const dx of [-5, 0, 5]) {
      for (const dy of [-3, -1, 0, 1, 3]) {
        const drop = dropTarget(rack, devices, { x: grab.x + dx, y: grab.y + dy }, thing, { anchorY });
        expect(drop).toMatchObject({ slot: 0, face: 'front', fits: true });
      }
    }
  });

  it("keeps its half when a half-width panel is held left of the rack's middle and wobbles", () => {
    useBuilderStore.getState().addHardware({
      id: 'mini-1', type: 'minipc', name: 'Mini', x: 0, y: 0, parent_id: RACK,
      details: { rack_position: 5, rack_half: 'right' },
    });
    const rack = device(RACK);
    const devices = useBuilderStore.getState().hardwareNodes.filter(node => node.parent_id === RACK);
    const panel = flowNode('mini-1');
    // Held 4 px inside its left edge: the pointer is left of the rack's middle, the panel is not.
    const grab = { x: panel.position.x + 4, y: panel.position.y + 10 };
    const anchor = { anchorX: grab.x - panel.position.x, anchorY: grab.y - panel.position.y };
    const thing = { kind: 'device' as const, type: 'minipc', details: device('mini-1').details, id: 'mini-1' };
    for (const dx of [-5, 0, 5]) {
      const drop = dropTarget(rack, devices, { x: grab.x + dx, y: grab.y }, thing, anchor);
      expect(drop).toMatchObject({ slot: 5, half: 'right', fits: true });
    }
  });
});

describe('a rack under review', () => {
  it('does not count the devices a proposal removes', () => {
    const { hardwareNodes } = useBuilderStore.getState();
    const ghost = { ...device(SERVER), id: 'ghost' };
    const counted = rackCanvas([...hardwareNodes, ghost], new Set(['ghost']));
    expect(counted.racks.get(RACK)!.clashIds).toEqual([]);
    expect(counted.panels.get(SERVER)!.clash).toBe(false);
    expect(counted.panels.get('ghost')).toMatchObject({ rackWidth: 19 });
    expect(rackCanvas([...hardwareNodes, ghost]).panels.get(SERVER)!.clash).toBe(true);
  });
});

describe('during a review', () => {
  it('changes nothing', () => {
    useBuilderStore.setState({
      proposalPreview: {
        hardwareNodes: [],
        nodes: [],
        edges: [],
        validationIssues: [],
        changedNodeIds: [],
        focus: null,
      } as unknown as ProposalPreviewState,
    });
    const before = useBuilderStore.getState();
    const locked = 'Nothing can be changed while a proposal is reviewed.';
    expect(before.mountDevice(PC, RACK, { face: 'front', slot: 4, half: null, side: null, units: 4 })).toBe(locked);
    expect(before.moveInRack(SWITCH, 'down')).toBe(locked);
    expect(before.unmountDevice(SERVER, { x: 0, y: 0 })).toBe(locked);
    expect(before.updateMount(SWITCH, { face: 'rear' })).toBe(locked);
    expect(before.updateRack(RACK, { size: 20 })).toBe(locked);
    expect(before.addRackItem(RACK, 'blank')).toBe(locked);
    before.duplicateHardware(RACK);
    const after = useBuilderStore.getState();
    expect(after.hardwareNodes).toBe(before.hardwareNodes);
    expect(after.nodes).toBe(before.nodes);
    expect(after.historyPast).toBe(before.historyPast);
  });
});
