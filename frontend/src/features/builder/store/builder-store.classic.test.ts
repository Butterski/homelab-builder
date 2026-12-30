/**
 * Classic racks in the builder store: a rack made before the elevation keeps
 * its look and behaviour (no load repair, cards kept inside it, mounted at the
 * nearest free row), and redrawing it to scale keeps what its owner saw.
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

import { useBuilderStore, type ProposalPreviewState } from './builder-store';
import { useRackView } from './rack-view';
import type { Build, BuildNode } from '../api/builds';
import { classicFreeSlot, migrationMessage } from '../lib/rack/edits';
import { estimateNodeSize } from '../lib/layout/from-flow';
import {
  classicMountRect,
  classicRackBox,
  mountOf,
  rackSpecOf,
  unitNumber,
  unitsRect,
} from '../lib/rack/geometry';

const RACK = 'rack-1';
const SERVER = 'server-1';
const SWITCH = 'switch-1';
const VPS = 'vps-1';
const GPU = 'gpu-1';
const PC = 'pc-1';

function classicBuild(extra: BuildNode[] = []): Build {
  return {
    id: 'build-1',
    user_id: 'user-1',
    name: 'Lab',
    revision: 1,
    settings: {},
    created_at: '2026-12-01T10:00:00Z',
    updated_at: '2026-12-01T10:00:00Z',
    nodes: [
      { id: RACK, type: 'rack', name: 'Main rack', x: 100, y: 100, details: { rack_size: 12, rack_style: 'classic' } },
      { id: SERVER, type: 'server_v2', name: 'Server', x: 28, y: 40, parent_id: RACK, details: { rack_position: 0 } },
      // On the server's second row: a classic rack let cards overlap.
      { id: SWITCH, type: 'switch', name: 'Switch', x: 28, y: 130, parent_id: RACK, details: { rack_position: 1, ports: 8 } },
      // No rack_position: its stored y puts it on row 3.
      { id: VPS, type: 'vps', name: 'VPS', x: 28, y: 40 + 3 * 90, parent_id: RACK, details: {} },
      { id: GPU, type: 'gpu', name: 'GPU 1', x: 28, y: 580, parent_id: RACK, details: { rack_position: 6 } },
      { id: PC, type: 'pc', name: 'PC', x: 800, y: 120, details: {} },
      ...extra,
    ],
    edges: [],
  };
}

function open(build: Build = classicBuild()) {
  const store = useBuilderStore.getState();
  store.clearCurrentBuild();
  store.setCurrentBuildId(build.id);
  store.loadBuild(build.id, build.name, build);
}

const device = (id: string) => useBuilderStore.getState().hardwareNodes.find(node => node.id === id)!;
const flowNode = (id: string) => useBuilderStore.getState().nodes.find(node => node.id === id)!;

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

beforeEach(() => open());

describe('a classic rack', () => {
  it('loads as it was: nothing changes and nothing is unsaved', () => {
    const served = classicBuild().nodes!;
    for (const node of served) {
      expect(device(node.id).details).toEqual(node.details);
      expect(device(node.id).parent_id).toBe(node.parent_id);
      expect({ x: device(node.id).x, y: device(node.id).y }).toEqual({ x: node.x, y: node.y });
    }
    expect(useBuilderStore.getState().hasUnsavedChanges()).toBe(false);
    expect(useBuilderStore.getState().saveState).toBe('saved');

    expect(flowNode(RACK)).toMatchObject({ type: 'rack', style: classicRackBox(12) });
    // Its cards stay inside it, on their rows: the VPS where its stored y puts it.
    for (const [id, row, units] of [[SERVER, 0, 2], [SWITCH, 1, 1], [VPS, 3, 1], [GPU, 6, 2]] as const) {
      const rect = classicMountRect(row, units);
      expect(flowNode(id)).toMatchObject({ parentId: RACK, extent: 'parent', position: { x: rect.x, y: rect.y } });
    }
  });

  it('takes a card at the nearest free row, on top of another when it is full', () => {
    const { hardwareNodes } = useBuilderStore.getState();
    // Rows 0-3 and 6-7 hold cards: a 4U PC wanted at row 0 goes to rows 8-11.
    expect(classicFreeSlot(hardwareNodes, device(RACK), null, 0, 4)).toBe(8);
    expect(classicFreeSlot(hardwareNodes, device(RACK), null, 5, 6)).toBe(5);

    const steps = useBuilderStore.getState().historyPast.length;
    expect(useBuilderStore.getState().mountClassic(PC, RACK, 8, { from: { x: 800, y: 120 } })).toBeNull();
    const rect = classicMountRect(8, 4);
    expect(device(PC)).toMatchObject({ parent_id: RACK, details: { rack_position: 8 } });
    expect(flowNode(PC)).toMatchObject({ parentId: RACK, extent: 'parent', position: { x: rect.x, y: rect.y } });
    const { nodes, historyPast } = useBuilderStore.getState();
    expect(nodes.findIndex(node => node.id === RACK)).toBeLessThan(nodes.findIndex(node => node.id === PC));
    expect(historyPast).toHaveLength(steps + 1);
    useBuilderStore.getState().undo();
    expect(device(PC).parent_id).toBeUndefined();
    expect(flowNode(PC).position).toEqual({ x: 800, y: 120 });
  });

  it('gives a card the units it moves to, and drops the keys only an elevation has', () => {
    useBuilderStore.getState().updateHardware(PC, { details: { rack_face: 'rear', rack_half: 'left', rack_depth: 'half' } });
    useBuilderStore.getState().mountClassic(PC, RACK, 8);
    expect(device(PC).details).toEqual({ rack_position: 8 });
  });

  it('lets a card be dragged out, at its place on the canvas', () => {
    expect(useBuilderStore.getState().unmountDevice(SERVER, { x: 500, y: 40 })).toBeNull();
    expect(device(SERVER)).toMatchObject({ x: 500, y: 40, parent_id: undefined });
    expect(flowNode(SERVER).parentId).toBeUndefined();
    expect(flowNode(SERVER)).not.toHaveProperty('extent');
  });

  it('copies as a rack in the new view', () => {
    useBuilderStore.getState().duplicateHardware(RACK);
    const copy = useBuilderStore.getState().hardwareNodes.find(node => node.type === 'rack' && node.id !== RACK)!;
    expect(copy.details?.rack_style).toBeUndefined();
    expect(copy.details?.rack_numbering).toBe('top');
  });
});

describe('redrawing to scale', () => {
  it('keeps every unit number and height, sets down what an elevation refuses and moves clashes apart, as one undo step', () => {
    const steps = useBuilderStore.getState().historyPast.length;
    const result = useBuilderStore.getState().migrateRack(RACK);
    expect(result).toEqual({
      message: 'Main rack is now drawn to scale. Switch moved to U3; VPS and GPU 1 were set down beside the rack.',
    });

    const rack = device(RACK);
    expect(rack.details).toEqual({ rack_size: 12, rack_numbering: 'top' });
    const spec = rackSpecOf(rack.details);
    // The server keeps its row and its height, now written down.
    expect(device(SERVER).details).toEqual({ rack_position: 0, rack_units: 2 });
    expect(unitNumber(spec, 0)).toBe(1);
    // The switch shared the server's second row: it moves to the nearest free one.
    expect(device(SWITCH).details).toMatchObject({ rack_position: 2, rack_units: 1 });
    // A VPS and a part go beside the rack.
    for (const id of [VPS, GPU]) {
      expect(device(id).parent_id).toBeUndefined();
      expect(device(id).details?.rack_position).toBeUndefined();
      expect(device(id).x).toBeGreaterThan(rack.x);
    }
    // The rack and its devices are drawn as an elevation: panels, not kept inside.
    expect(flowNode(RACK).style).toEqual(expect.objectContaining({ width: expect.any(Number) }));
    const rect = unitsRect(spec, ['front'], { slot: 0, units: 2, face: 'front', half: null });
    expect(flowNode(SERVER)).toMatchObject({ position: { x: rect.x, y: rect.y }, parentId: RACK });
    expect(flowNode(SERVER)).not.toHaveProperty('extent');
    expect(mountOf('server_v2', device(SERVER).details).units).toBe(2);

    expect(useBuilderStore.getState().historyPast).toHaveLength(steps + 1);
    useBuilderStore.getState().undo();
    expect(device(RACK).details?.rack_style).toBe('classic');
    expect(device(VPS).parent_id).toBe(RACK);
    expect(flowNode(SERVER)).toMatchObject({ extent: 'parent' });
  });

  it('redraws every classic rack at once, as one undo step', () => {
    open(
      classicBuild([
        { id: 'rack-2', type: 'rack', name: 'Cabin rack', x: 900, y: 100, details: { rack_size: 6, rack_style: 'classic' } },
        { id: 'nas-2', type: 'nas', name: 'NAS', x: 28, y: 40, parent_id: 'rack-2', details: {} },
      ]),
    );
    const steps = useBuilderStore.getState().historyPast.length;
    expect(useBuilderStore.getState().migrateAllRacks()).toEqual({
      message: '2 racks are now drawn to scale. Switch moved to U3; VPS and GPU 1 were set down beside their racks.',
    });
    expect(device('rack-2').details?.rack_style).toBeUndefined();
    expect(device('nas-2').details).toEqual({ rack_position: 0, rack_units: 2 });
    expect(useBuilderStore.getState().historyPast).toHaveLength(steps + 1);
    expect(useBuilderStore.getState().migrateAllRacks()).toEqual({ error: 'There is no classic rack to redraw' });
  });

  it('says what moved in plain words', () => {
    expect(migrationMessage(['Main rack'], [], [])).toBe('Main rack is now drawn to scale.');
    const moved = [
      { name: 'Proxmox 2', units: 'U14–U15' },
      { name: 'NAS', units: 'U3' },
    ];
    expect(migrationMessage(['Main rack'], moved, ['GPU 1'])).toBe(
      'Main rack is now drawn to scale. Proxmox 2 moved to U14–U15 and NAS moved to U3; GPU 1 was set down beside the rack.',
    );
    expect(migrationMessage(['A', 'B', 'C'], [], ['x', 'y', 'z'])).toBe(
      '3 racks are now drawn to scale. x, y and z were set down beside their racks.',
    );
  });

  it('leaves no card on another, with two classic racks standing 60 px apart', () => {
    const second = 100 + classicRackBox(12).width + 60;
    const build = classicBuild([
      { id: 'rack-2', type: 'rack', name: 'Cabin rack', x: second, y: 100, details: { rack_size: 12, rack_style: 'classic' } },
      { id: 'nas-2', type: 'nas', name: 'NAS', x: 28, y: 40, parent_id: 'rack-2', details: {} },
      { id: 'vps-2', type: 'vps', name: 'VPS 2', x: 28, y: 400, parent_id: 'rack-2', details: {} },
    ]);
    open({ ...build, nodes: build.nodes?.filter(node => node.id !== PC) });
    expect(useBuilderStore.getState().migrateAllRacks()).not.toHaveProperty('error');
    expect(overlapping()).toEqual([]);
  });

  it('is refused during a review', () => {
    useBuilderStore.setState({
      proposalPreview: { hardwareNodes: [], nodes: [], edges: [], validationIssues: [], changedNodeIds: [], focus: null } as unknown as ProposalPreviewState,
    });
    const before = useBuilderStore.getState().hardwareNodes;
    expect(useBuilderStore.getState().migrateRack(RACK)).toEqual({ error: 'Nothing can be changed while a proposal is reviewed.' });
    expect(useBuilderStore.getState().hardwareNodes).toBe(before);
  });
});

describe('the rack view', () => {
  it('closes when its rack is deleted, and when the build is closed', () => {
    useRackView.getState().open(RACK);
    useBuilderStore.getState().removeHardware(SERVER);
    expect(useRackView.getState().rackId).toBe(RACK);
    useBuilderStore.getState().removeHardware(RACK);
    expect(useRackView.getState().rackId).toBeNull();

    open();
    useRackView.getState().open(RACK);
    useBuilderStore.getState().onNodesChange([{ id: RACK, type: 'remove' }]);
    expect(useRackView.getState().rackId).toBeNull();

    open();
    useRackView.getState().open(RACK);
    useBuilderStore.getState().clearCurrentBuild();
    expect(useRackView.getState().rackId).toBeNull();
  });
});
