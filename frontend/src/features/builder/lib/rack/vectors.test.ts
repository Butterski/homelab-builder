/// <reference types="node" />
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  classicSlotOf,
  deviceWidthOf,
  isClassicMountable,
  isRackable,
  mountOf,
  mountRect,
  rackBox,
  rackFaces,
  rackSpecOf,
  slotForLowestUnit,
  unitLabel,
  unitSpan,
} from './geometry';
import {
  clashes,
  firstFreeSlot,
  itemWant,
  nearestFreeSlot,
  placeUnplaced,
  rackContents,
  slotsAfterResize,
  usedUnits,
  wantOf,
} from './occupancy';

// The rack rules exist twice: here and in backend/internal/rack. Both test
// against this file's vectors. When a rule changes on purpose, run this test
// with RACK_VECTORS=write to rewrite the file, then make the Go side agree.

const FILE = resolve(process.cwd(), '../backend/internal/rack/testdata/vectors.json');

type Details = Record<string, unknown>;
type Device = { id: string; name: string; type: string; details: Details };

const RACKS: Details[] = [
  {},
  { rack_size: 12 },
  { rack_size: 42, rack_width: 10, rack_numbering: 'top' },
  { rack_size: 0 },
  { rack_size: 61, rack_width: 23, rack_numbering: 'sideways', rack_show_rear: 'yes' },
  { rack_size: 9, rack_show_rear: true },
  {
    rack_size: 6,
    rack_items: [
      { id: 'pp', kind: 'patch_panel', position: 0, units: 1, ports: 48 },
      { id: 'bl', kind: 'blank', position: 5, label: '  Vent  ', face: 'rear', half: 'left' },
      { id: 'xx', kind: 'mystery', position: 1 },
      { kind: 'shelf', position: 1 },
      { id: 'sh', kind: 'shelf', position: 9, units: 3 },
      { id: 'pp2', kind: 'patch_panel', position: 2, ports: 500 },
    ],
  },
  // Classic racks: one column numbered from the top; what an elevation adds is ignored.
  { rack_style: 'classic', rack_size: 12 },
  {
    rack_style: 'classic',
    rack_size: 30,
    rack_width: 10,
    rack_numbering: 'bottom',
    rack_show_rear: true,
    rack_items: [{ id: 'pp', kind: 'patch_panel', position: 0 }],
  },
  { rack_style: 'retro', rack_size: 12 },
];

/** The width a device is built for, from its form factor. */
const FORM_FACTORS: Details[] = [
  { form_factor: '2U rack' },
  { form_factor: '1U Rack' },
  { form_factor: '1U rack, 10-inch' },
  { form_factor: '10" rack' },
  { form_factor: 'desktop' },
  { form_factor: 'mini-pc' },
  {},
];

/** Classic cards: their row from rack_position, else from their y (relative to the rack). */
const CLASSIC_SLOTS: Array<{ details: Details; y: number }> = [
  { details: { rack_position: 4 }, y: 0 },
  { details: {}, y: 40 },
  { details: {}, y: 40 + 3 * 90 + 44 },
  { details: {}, y: 40 + 3 * 90 + 46 },
  { details: { rack_position: -2 }, y: -500 },
  { details: { rack_position: 1.5 }, y: 40 + 90 },
];

const MOUNTS: Array<[string, Details]> = [
  ['server', {}],
  ['server', { rack_position: 3, rack_units: 1, rack_face: 'rear', rack_depth: 'half' }],
  ['switch', { rack_position: 0 }],
  ['ups', { rack_position: -1 }],
  ['nas', { rack_position: 2.5, rack_units: 0 }],
  ['minipc', { rack_position: 4, rack_half: 'right' }],
  ['pdu', { rack_mount: 'side', rack_side: 'left', rack_units: 20, rack_position: 0, rack_half: 'left' }],
  ['pdu', { rack_mount: 'side', rack_position: 2 }],
  ['switch', { rack_mount: 'side', rack_side: 'left', rack_position: 1 }],
  ['pc', { rack_face: 'sideways', rack_depth: 'deep' }],
  ['router', {}],
  ['modem', { rack_units: 3 }],
];

/** Types that can or cannot be mounted: racks, VPS, floor types and parts never. */
const RACKABLE = ['server', 'switch', 'pdu', 'ups', 'rack', 'vps', 'console', 'lan_table', 'cpu', 'gpu', 'disk', 'hba', 'pcie', 'ram'];

const LABELS: Array<{ size: number; numbering: 'bottom' | 'top'; slot: number; units: number }> = [
  { size: 12, numbering: 'bottom', slot: 0, units: 1 },
  { size: 12, numbering: 'bottom', slot: 0, units: 2 },
  { size: 12, numbering: 'bottom', slot: 11, units: 1 },
  { size: 42, numbering: 'bottom', slot: 20, units: 4 },
  { size: 12, numbering: 'top', slot: 0, units: 1 },
  { size: 12, numbering: 'top', slot: 4, units: 3 },
];

const LAB: Device[] = [
  { id: 'sw', name: 'Core switch', type: 'switch', details: { rack_position: 0 } },
  { id: 'srv', name: 'Proxmox 1', type: 'server', details: { rack_position: 2 } },
  { id: 'nas', name: 'NAS', type: 'nas', details: { rack_position: 3 } },
  { id: 'ups', name: 'UPS', type: 'ups', details: {} },
  { id: 'pdu', name: 'PDU', type: 'pdu', details: {} },
  { id: 'sw2', name: 'Rear switch', type: 'switch', details: { rack_position: 0, rack_face: 'rear' } },
  { id: 'm1', name: 'Mini 1', type: 'minipc', details: { rack_position: 6, rack_half: 'left' } },
  { id: 'm2', name: 'Mini 2', type: 'minipc', details: { rack_position: 6, rack_half: 'right' } },
  { id: 'm3', name: 'Mini 3', type: 'minipc', details: {} },
  { id: 'vp1', name: 'Vertical PDU', type: 'pdu', details: { rack_mount: 'side', rack_side: 'right', rack_units: 6, rack_face: 'rear', rack_position: 1 } },
  { id: 'vp2', name: 'Second PDU', type: 'pdu', details: { rack_mount: 'side', rack_side: 'right', rack_units: 4, rack_face: 'rear', rack_position: 4 } },
];

const PLACEMENTS: Array<{ name: string; rack: Details; devices: Device[] }> = [
  { name: 'lab', rack: { rack_size: 12, rack_items: [{ id: 'pp', kind: 'patch_panel', position: 1 }] }, devices: LAB },
  {
    name: 'full',
    rack: { rack_size: 4 },
    devices: [
      { id: 'a', name: 'A', type: 'server', details: { rack_position: 0 } },
      { id: 'b', name: 'B', type: 'server', details: { rack_position: 2 } },
      { id: 'c', name: 'C', type: 'switch', details: {} },
    ],
  },
  {
    name: 'depth',
    rack: { rack_size: 6, rack_show_rear: true },
    devices: [
      { id: 'f', name: 'Front switch', type: 'switch', details: { rack_position: 1 } },
      { id: 'r', name: 'Rear switch', type: 'switch', details: { rack_position: 1, rack_face: 'rear' } },
      { id: 's', name: 'Server', type: 'server', details: { rack_position: 3, rack_face: 'rear' } },
      { id: 'p', name: 'Patch', type: 'switch', details: { rack_position: 4 } },
    ],
  },
];

// The rear is seen from the rear: a full-depth device in the front's left half
// takes the rear's right half.
PLACEMENTS.push({
  name: 'mirror',
  rack: { rack_size: 6, rack_show_rear: true },
  devices: [
    { id: 'n', name: 'NAS', type: 'nas', details: { rack_position: 0, rack_half: 'left' } },
    { id: 'rl', name: 'Rear left', type: 'switch', details: { rack_position: 0, rack_face: 'rear', rack_half: 'left' } },
    { id: 'rr', name: 'Rear right', type: 'switch', details: { rack_position: 1, rack_face: 'rear', rack_half: 'right' } },
    { id: 'fr', name: 'Front right', type: 'minipc', details: { rack_position: 0, rack_half: 'right' } },
  ],
});

// A device may stand on a shelf; another accessory may not share its units.
PLACEMENTS.push({
  name: 'shelf',
  rack: {
    rack_size: 6,
    rack_items: [
      { id: 'sh', kind: 'shelf', position: 2, units: 2 },
      { id: 'pp', kind: 'patch_panel', position: 0 },
    ],
  },
  devices: [
    { id: 'mo', name: 'Modem', type: 'modem', details: { rack_position: 3, rack_half: 'left' } },
    { id: 'sw', name: 'Switch', type: 'switch', details: { rack_position: 0 } },
  ],
});

// A device stands on a shelf only on its face, within its width, above its ledge.
PLACEMENTS.push({
  name: 'ledges',
  rack: {
    rack_size: 8,
    rack_show_rear: true,
    rack_items: [
      { id: 'rs', kind: 'shelf', position: 1, units: 2, face: 'rear' },
      { id: 'ls', kind: 'shelf', position: 5, units: 2, half: 'left' },
    ],
  },
  devices: [
    { id: 'srv', name: 'Server', type: 'server', details: { rack_position: 1 } },
    { id: 'wide', name: 'Wide', type: 'minipc', details: { rack_position: 5 } },
    { id: 'hang', name: 'Hanging', type: 'nas', details: { rack_position: 6, rack_half: 'left', rack_depth: 'half' } },
  ],
});

// A device dropped next to a shelf goes to empty units unless it is put on the shelf.
PLACEMENTS.push({
  name: 'nearshelf',
  rack: { rack_size: 10, rack_items: [{ id: 'sh', kind: 'shelf', position: 4, units: 2 }] },
  devices: [{ id: 'sw', name: 'Switch', type: 'switch', details: { rack_position: 3 } }],
});

/** Free units for accessories: a shelf goes under devices, nothing else does. */
const ITEM_FREE: Array<{ rack: string; item: { kind: 'patch_panel' | 'shelf' | 'blank'; units: number; face: 'front' | 'rear'; half: null | 'left' | 'right' }; preferred: number; ignore?: string }> = [
  { rack: 'shelf', item: { kind: 'patch_panel', units: 1, face: 'front', half: null }, preferred: 2 },
  { rack: 'shelf', item: { kind: 'shelf', units: 1, face: 'front', half: null }, preferred: 3 },
  { rack: 'shelf', item: { kind: 'shelf', units: 2, face: 'front', half: null }, preferred: 3, ignore: 'sh' },
  { rack: 'lab', item: { kind: 'blank', units: 1, face: 'front', half: null }, preferred: 1 },
];

const FREE: Array<{ rack: string; want: { type: string; details: Details }; preferred: number; ignore?: string }> = [
  { rack: 'shelf', want: { type: 'minipc', details: { rack_half: 'right' } }, preferred: 3 },
  { rack: 'shelf', want: { type: 'switch', details: {} }, preferred: 0 },
  { rack: 'nearshelf', want: { type: 'nas', details: { rack_depth: 'half' } }, preferred: 3 },
  { rack: 'nearshelf', want: { type: 'nas', details: { rack_depth: 'half' } }, preferred: 4 },
  { rack: 'ledges', want: { type: 'switch', details: {} }, preferred: 5 },
  { rack: 'ledges', want: { type: 'minipc', details: { rack_half: 'left' } }, preferred: 5, ignore: 'wide' },
  { rack: 'lab', want: { type: 'server', details: {} }, preferred: 0 },
  { rack: 'lab', want: { type: 'switch', details: {} }, preferred: 6 },
  { rack: 'lab', want: { type: 'minipc', details: { rack_half: 'left' } }, preferred: 6 },
  { rack: 'lab', want: { type: 'nas', details: { rack_position: 3 } }, preferred: 3, ignore: 'nas' },
  { rack: 'full', want: { type: 'switch', details: {} }, preferred: 1 },
  { rack: 'depth', want: { type: 'switch', details: { rack_face: 'rear' } }, preferred: 4 },
  { rack: 'depth', want: { type: 'server', details: {} }, preferred: 0 },
  { rack: 'mirror', want: { type: 'switch', details: { rack_face: 'rear', rack_half: 'right' } }, preferred: 0 },
  { rack: 'mirror', want: { type: 'switch', details: { rack_face: 'rear', rack_half: 'left' } }, preferred: 1 },
  { rack: 'mirror', want: { type: 'server', details: { rack_half: 'right' } }, preferred: 0 },
];

const RESIZES: Array<{ size: number; numbering: 'bottom' | 'top'; to: number }> = [
  { size: 12, numbering: 'bottom', to: 24 },
  { size: 12, numbering: 'bottom', to: 6 },
  { size: 12, numbering: 'bottom', to: 9 },
  { size: 12, numbering: 'top', to: 8 },
  { size: 12, numbering: 'top', to: 5 },
];
const RESIZED = [
  { id: 'a', name: 'Top switch', slot: 0, units: 1 },
  { id: 'b', name: 'Server', slot: 6, units: 2 },
  { id: 'c', name: 'UPS', slot: 10, units: 2 },
];

function compute() {
  const racks = RACKS.map(details => {
    const spec = rackSpecOf(details);
    return {
      details,
      spec,
      faces: rackFaces(spec, false),
      faces_rear_in_use: rackFaces(spec, true),
      box: rackBox(spec, rackFaces(spec, false)),
      box_with_rear: rackBox(spec, ['front', 'rear']),
    };
  });
  const mounts = MOUNTS.map(([type, details]) => {
    const mount = mountOf(type, details);
    const rack19 = rackSpecOf({ rack_size: 24 });
    const rack10 = rackSpecOf({ rack_size: 24, rack_width: 10 });
    const classic = mountOf(type, details, 'classic');
    return {
      type,
      details,
      mount,
      rect_19_front: mountRect(rack19, ['front'], mount),
      rect_19_both: mountRect(rack19, ['front', 'rear'], mount),
      rect_10_both: mountRect(rack10, ['front', 'rear'], mount),
      classic_mount: classic,
      classic_rect: mountRect(rackSpecOf({ rack_size: 24, rack_style: 'classic' }), ['front'], classic),
    };
  });
  const classicSlots = CLASSIC_SLOTS.map(entry => ({ ...entry, slot: classicSlotOf(entry.details, entry.y) }));
  const labels = LABELS.map(entry => ({
    ...entry,
    label: unitLabel(entry, entry.slot, entry.units),
    span: unitSpan(entry, entry.slot, entry.units),
    slot_for_low: slotForLowestUnit(entry, unitSpan(entry, entry.slot, entry.units).low, entry.units),
  }));
  const contentsOf = (rack: Details, devices: Device[]) => rackContents(rackSpecOf(rack), devices);
  const placements = PLACEMENTS.map(({ name, rack, devices }) => {
    const spec = rackSpecOf(rack);
    const contents = contentsOf(rack, devices);
    return {
      name,
      rack,
      devices,
      clashes: clashes(contents).map(([a, b]) => [a.id, b.id]),
      placed: Object.fromEntries(placeUnplaced(spec, contents)),
      used_front: usedUnits(spec, contents.blocks, 'front'),
      used_rear: usedUnits(spec, contents.blocks, 'rear'),
    };
  });
  const free = FREE.map(entry => {
    const placement = PLACEMENTS.find(candidate => candidate.name === entry.rack)!;
    const spec = rackSpecOf(placement.rack);
    const { blocks } = contentsOf(placement.rack, placement.devices);
    const want = wantOf(mountOf(entry.want.type, entry.want.details));
    return {
      ...entry,
      nearest: nearestFreeSlot(spec, blocks, want, entry.preferred, entry.ignore),
      first_top: firstFreeSlot(spec, blocks, want, 'top', entry.ignore),
      first_bottom: firstFreeSlot(spec, blocks, want, 'bottom', entry.ignore),
    };
  });
  const resizes = RESIZES.map(entry => {
    const result = slotsAfterResize(entry, entry.to, RESIZED);
    return { ...entry, things: RESIZED, result: 'error' in result ? { error: result.error } : { slots: Object.fromEntries(result.slots) } };
  });
  const itemFree = ITEM_FREE.map(entry => {
    const placement = PLACEMENTS.find(candidate => candidate.name === entry.rack)!;
    const spec = rackSpecOf(placement.rack);
    const { blocks } = contentsOf(placement.rack, placement.devices);
    return { ...entry, nearest: nearestFreeSlot(spec, blocks, itemWant(entry.item), entry.preferred, entry.ignore) };
  });
  const rackable = RACKABLE.map(type => ({ type, rackable: isRackable(type), classic: isClassicMountable(type) }));
  const widths = FORM_FACTORS.map(details => ({ details, width: deviceWidthOf(details) }));
  return { racks, mounts, labels, placements, free, resizes, rackable, classic_slots: classicSlots, item_free: itemFree, widths };
}

describe('rack vectors shared with the backend', () => {
  it('match backend/internal/rack/testdata/vectors.json', () => {
    const computed = JSON.parse(JSON.stringify(compute()));
    if (process.env.RACK_VECTORS === 'write') {
      writeFileSync(FILE, `${JSON.stringify(computed, null, 2)}\n`);
    }
    const stored = JSON.parse(readFileSync(FILE, 'utf8'));
    expect(computed).toEqual(stored);
  });
});
