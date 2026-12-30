import { describe, expect, it } from 'vitest';
import {
  elevationWidth,
  mountOf,
  classicMountRect,
  classicRackBox,
  classicSlotOf,
  deviceUnitsOf,
  deviceWidthOf,
  isClassicMountable,
  isRackable,
  mountRect,
  mountTargetAt,
  panelHandles,
  rackBox,
  rackFaces,
  rackSpecOf,
  PANEL_INSET_PX,
  equipmentLeft,
  RACK_BODY_TOP,
  RACK_EQUIPMENT_PX,
  RACK_UNIT_PX,
  slotForLowestUnit,
  unitLabel,
  unitsRect,
} from './geometry';
import {
  clashes,
  firstFreeSlot,
  fitsAt,
  itemWant,
  nearestFreeSlot,
  placeUnplaced,
  rackContents,
  slotsAfterResize,
  usedUnits,
  wantOf,
} from './occupancy';

describe('rack geometry', () => {
  it('numbers units from the bottom unless the rack says otherwise', () => {
    const rack = rackSpecOf({ rack_size: 12 });
    expect(unitLabel(rack, 0, 1)).toBe('U12');
    expect(unitLabel(rack, 10, 2)).toBe('U1–U2');
    const top = rackSpecOf({ rack_size: 12, rack_numbering: 'top' });
    expect(unitLabel(top, 0, 1)).toBe('U1');
    expect(unitLabel(top, 10, 2)).toBe('U11–U12');
    for (const spec of [rack, top]) {
      for (let slot = 0; slot < 10; slot++) {
        const low = Number(/U(\d+)/.exec(unitLabel(spec, slot, 3))?.[1]);
        expect(slotForLowestUnit(spec, low, 3)).toBe(slot);
      }
    }
  });

  it('draws a unit a tenth of the equipment width, well under half as tall as a classic unit, and both faces side by side', () => {
    const rack = rackSpecOf({ rack_size: 42 });
    expect(RACK_EQUIPMENT_PX[19] / RACK_UNIT_PX).toBe(10);
    const front = rackBox(rack, ['front']);
    expect(front.height).toBeLessThan(classicRackBox(42).height / 2);
    expect(rackBox(rack, ['front', 'rear']).width).toBeGreaterThan(2 * front.width);
    const mini = rackSpecOf({ rack_size: 8, rack_width: 10 });
    expect(elevationWidth(mini.width)).toBeLessThan(elevationWidth(rack.width));
  });

  it('shows the rear when asked, or when something is mounted there', () => {
    expect(rackFaces(rackSpecOf({}), false)).toEqual(['front']);
    expect(rackFaces(rackSpecOf({}), true)).toEqual(['front', 'rear']);
    expect(rackFaces(rackSpecOf({ rack_show_rear: true }), false)).toEqual(['front', 'rear']);
    expect(rackFaces(rackSpecOf({ rack_items: [{ id: 'b', kind: 'blank', face: 'rear' }] }), false)).toEqual([
      'front',
      'rear',
    ]);
  });

  it('puts a half-width device in its half of the unit row', () => {
    const rack = rackSpecOf({ rack_size: 12 });
    const left = unitsRect(rack, ['front'], { slot: 3, units: 1, face: 'front', half: 'left' });
    const right = unitsRect(rack, ['front'], { slot: 3, units: 1, face: 'front', half: 'right' });
    expect(right.x).toBeGreaterThan(left.x + left.width);
    expect(left.height).toBe(RACK_UNIT_PX - 2 * PANEL_INSET_PX);
  });

  it('turns a pointer into a face, the slot under the middle of the device, and a half', () => {
    const rack = rackSpecOf({ rack_size: 12 });
    const faces = rackFaces(rack, true);
    const rearX = rackBox(rack, faces).width - 20;
    const rowY = (slot: number) => RACK_BODY_TOP + slot * RACK_UNIT_PX;
    expect(mountTargetAt(rack, faces, { x: 100, y: rowY(5) + RACK_UNIT_PX / 2 }, 1, false)).toEqual({
      face: 'front',
      slot: 5,
      half: null,
    });
    expect(mountTargetAt(rack, faces, { x: rearX, y: rowY(11) }, 2, false)?.slot).toBe(10);
    // A 2U thing held 8 px below its top (by its name) at row 4 stays there until the pointer has moved half a unit.
    const held = (dy: number) => mountTargetAt(rack, faces, { x: 100, y: rowY(4) + 8 + dy }, 2, false, 8)?.slot;
    expect([held(0), held(3), held(-5), held(RACK_UNIT_PX / 2 - 1)]).toEqual([4, 4, 4, 4]);
    expect(held(RACK_UNIT_PX / 2 + 1)).toBe(5);
    // A half-width thing grabbed 10 px from its inner edge keeps its half through a slip across the middle.
    const equipment = equipmentLeft(rack, faces, 'front');
    const middle = equipment + RACK_EQUIPMENT_PX[19] / 2;
    const leftHalf = (x: number) => mountTargetAt(rack, faces, { x, y: rowY(2) + 5 }, 1, true, 5, RACK_EQUIPMENT_PX[19] / 2 - 10)?.half;
    expect([leftHalf(middle - 10), leftHalf(middle - 4), leftHalf(middle + 5)]).toEqual(['left', 'left', 'left']);
    expect(leftHalf(middle + 120)).toBe('right');
    expect(mountTargetAt(rack, faces, { x: 60, y: rowY(0) }, 1, true)?.half).toBe('left');
    expect(mountTargetAt(rack, faces, { x: -5, y: rowY(0) }, 1, false)).toBeNull();
  });

  it('puts the inputs of a panel on its ears and the outputs along its bottom edge', () => {
    const size = { width: 250, height: 24 };
    const server = panelHandles('server', { nic_count: 2, bmc: true, psu_count: 2 }, mountOf('server', {}), size);
    const byId = Object.fromEntries(server.map(handle => [handle.id, handle]));
    expect(byId['target-0']).toMatchObject({ side: 'left', x: 0 });
    expect(byId['nic-1'].side).toBe('left');
    expect(byId.bmc.side).toBe('left');
    expect(byId['pwr-in-0']).toMatchObject({ side: 'right', x: 250 });
    expect(byId.eth0).toMatchObject({ side: 'bottom', y: 24 });

    const half = panelHandles('minipc', {}, mountOf('minipc', { rack_half: 'right' }), size);
    expect(half.filter(handle => handle.kind.endsWith('-in')).every(handle => handle.side === 'right')).toBe(true);

    const strip = panelHandles('pdu', { outlets: 4 }, mountOf('pdu', { rack_mount: 'side', rack_side: 'left' }), {
      width: 10,
      height: 300,
    });
    expect(strip.find(handle => handle.id === 'pwr-in-0')?.side).toBe('top');
    expect(strip.filter(handle => handle.kind === 'power-out').map(handle => handle.side)).toEqual([
      'right',
      'right',
      'right',
      'right',
    ]);
    expect(panelHandles('server', { psu_count: 2 }, mountOf('server', {}), size, { simpleMode: true }).some(h => h.id.startsWith('pwr'))).toBe(false);
  });
});

describe('device widths', () => {
  it('reads 19-inch gear from a rack form factor and 10-inch gear when it says so', () => {
    expect(deviceWidthOf({ form_factor: '2U rack' })).toBe(19);
    expect(deviceWidthOf({ form_factor: '1U rack, 10-inch' })).toBe(10);
    expect(deviceWidthOf({ form_factor: '10" rack' })).toBe(10);
    expect(deviceWidthOf({ form_factor: 'desktop' })).toBeNull();
    expect(deviceWidthOf({})).toBeNull();
  });
});

describe('classic racks', () => {
  const classic = rackSpecOf({ rack_style: 'classic', rack_size: 12, rack_width: 10, rack_numbering: 'bottom', rack_show_rear: true });

  it('read as one 19-inch column numbered from the top, whatever else is stored', () => {
    expect(classic).toEqual({ size: 12, width: 19, numbering: 'top', showRear: false, items: [], style: 'classic' });
    expect(rackSpecOf({ rack_size: 12 }).style).toBe('elevation');
    expect(unitLabel(classic, 0, 2)).toBe('U1–U2');
  });

  it('keep the classic look: 90 px per unit, cards right of the rail, classic default heights', () => {
    expect(rackBox(classic, ['front'])).toEqual(classicRackBox(12));
    expect(classicRackBox(12)).toEqual({ width: 280, height: 40 + 12 * 90 + 8 });
    const router = mountOf('router', { rack_position: 3, rack_face: 'rear', rack_half: 'left' }, 'classic');
    expect(router).toEqual({ slot: 3, units: 2, face: 'front', half: null, depth: 'half', side: null });
    expect(mountRect(classic, ['front'], router)).toEqual(classicMountRect(3, 2));
    expect(classicMountRect(3, 2)).toEqual({ x: 28, y: 40 + 270, width: 252, height: 174 });
    expect(deviceUnitsOf('ups', {}, 'classic')).toBe(4);
    expect(deviceUnitsOf('ups', {})).toBe(2);
  });

  it('take a card at its rack_position, else where its stored y puts it', () => {
    expect(classicSlotOf({ rack_position: 5 }, 40)).toBe(5);
    expect(classicSlotOf({}, 40 + 2 * 90 + 30)).toBe(2);
    expect(classicSlotOf({ rack_position: -1 }, 10)).toBe(0);
  });

  it('took what an elevation refuses: a VPS and parts, never a rack or a floor type', () => {
    for (const type of ['vps', 'gpu', 'disk']) {
      expect(isClassicMountable(type)).toBe(true);
      expect(isRackable(type)).toBe(false);
    }
    expect(isClassicMountable('rack')).toBe(false);
    expect(isClassicMountable('lan_table')).toBe(false);
  });
});

describe('rack occupancy', () => {
  const rack = rackSpecOf({ rack_size: 8, rack_show_rear: true });
  const devices = [
    { id: 'sw', name: 'Switch', type: 'switch', details: { rack_position: 0 } },
    { id: 'srv', name: 'Server', type: 'server', details: { rack_position: 2 } },
    { id: 'rear', name: 'Rear switch', type: 'switch', details: { rack_position: 0, rack_face: 'rear' } },
    { id: 'ups', name: 'UPS', type: 'ups', details: {} },
  ];

  it('lets a device stand on a shelf, but no other accessory', () => {
    const shelfRack = rackSpecOf({
      rack_size: 6,
      rack_items: [{ id: 'sh', kind: 'shelf', position: 2, units: 2 }],
    });
    const onShelf = rackContents(shelfRack, [{ id: 'modem', name: 'Modem', type: 'modem', details: { rack_position: 3 } }]);
    expect(clashes(onShelf)).toEqual([]);
    expect(nearestFreeSlot(shelfRack, onShelf.blocks, wantOf(mountOf('minipc', { rack_half: 'left' })), 2)).toBe(2);
    const panel = itemWant({ kind: 'patch_panel', units: 1, face: 'front', half: null });
    expect(nearestFreeSlot(shelfRack, onShelf.blocks, panel, 2)).toBe(1);
    const shelf = itemWant({ kind: 'shelf', units: 1, face: 'front', half: null });
    expect(nearestFreeSlot(shelfRack, onShelf.blocks, shelf, 3, 'sh')).toBe(3);
  });

  it('keeps a device on a shelf only on its face, within its width and above its ledge', () => {
    const rack = rackSpecOf({
      rack_size: 8,
      rack_show_rear: true,
      rack_items: [
        { id: 'rear', kind: 'shelf', position: 1, units: 2, face: 'rear' },
        { id: 'left', kind: 'shelf', position: 5, units: 2, half: 'left' },
      ],
    });
    const blocks = rackContents(rack, []).blocks;
    const fits = (type: string, details: Record<string, unknown>, slot: number) =>
      fitsAt(rack, blocks, wantOf(mountOf(type, details)), slot);
    // Through the rear shelf: a full-depth server at the front clashes, a half-depth switch does not.
    expect(fits('server', { rack_depth: 'full' }, 1)).toBe(false);
    expect(fits('switch', {}, 1)).toBe(true);
    // On the half-width shelf: the same half stands on it; the full width or the other half's overhang does not.
    expect(fits('minipc', { rack_half: 'left' }, 5)).toBe(true);
    expect(fits('minipc', {}, 5)).toBe(false);
    // Hanging through the ledge (bottom below the shelf's lowest unit) clashes; reaching above it does not.
    expect(fits('nas', { rack_half: 'left', rack_depth: 'half' }, 6)).toBe(false);
    expect(fits('nas', { rack_half: 'left', rack_depth: 'half' }, 4)).toBe(true);
  });

  it('drops a device near a shelf into empty units, unless it is pointed at the shelf', () => {
    const rack = rackSpecOf({ rack_size: 10, rack_items: [{ id: 'sh', kind: 'shelf', position: 4, units: 2 }] });
    const blocks = rackContents(rack, [{ id: 'sw', name: 'Switch', type: 'switch', details: { rack_position: 3 } }]).blocks;
    const nas = wantOf(mountOf('nas', { rack_depth: 'half' }));
    // Pointed at U-row 3 (taken), a 2U NAS goes to the empty rows 1–2, not onto the shelf below.
    expect(nearestFreeSlot(rack, blocks, nas, 3)).toBe(1);
    // Pointed at the shelf itself, it stands on it.
    expect(nearestFreeSlot(rack, blocks, nas, 4)).toBe(4);
  });

  it('places a device without a unit in empty units before it puts it on a shelf', () => {
    const rack = rackSpecOf({ rack_size: 4, rack_items: [{ id: 'sh', kind: 'shelf', position: 0, units: 2 }] });
    const blocks = rackContents(rack, []).blocks;
    expect(firstFreeSlot(rack, blocks, wantOf(mountOf('switch', {})), 'top')).toBe(2);
    const full = rackContents(rack, [{ id: 'a', name: 'A', type: 'server', details: { rack_position: 2, rack_depth: 'half' } }]).blocks;
    expect(firstFreeSlot(rack, full, wantOf(mountOf('switch', {})), 'top')).toBe(0);
  });

  it('lets half-depth devices share units front and back, never a full-depth one', () => {
    const contents = rackContents(rack, devices);
    expect(clashes(contents)).toEqual([]);
    const behindServer = wantOf(mountOf('switch', { rack_face: 'rear' }));
    expect(nearestFreeSlot(rack, contents.blocks, behindServer, 2)).toBe(1);
  });

  it('finds the next free gap and refuses when there is none', () => {
    const contents = rackContents(rackSpecOf({ rack_size: 3 }), [
      { id: 'a', name: 'A', type: 'server', details: { rack_position: 0 } },
    ]);
    const server = wantOf(mountOf('server', {}));
    expect(firstFreeSlot({ size: 3 }, contents.blocks, server, 'top')).toBeNull();
    expect(firstFreeSlot({ size: 3 }, contents.blocks, wantOf(mountOf('switch', {})), 'top')).toBe(2);
  });

  it('places a UPS without a unit at the bottom and other devices from the top', () => {
    const contents = rackContents(rack, [
      ...devices,
      { id: 'new', name: 'New switch', type: 'switch', details: {} },
    ]);
    const placed = placeUnplaced(rack, contents);
    expect(placed.get('ups')).toBe(6);
    expect(placed.get('new')).toBe(1);
  });

  it('keeps unit numbers when a rack grows or shrinks', () => {
    const things = [{ id: 'ups', name: 'UPS', slot: 6, units: 2 }];
    const grown = slotsAfterResize({ size: 8, numbering: 'bottom' }, 12, things);
    expect('slots' in grown && grown.slots.get('ups')).toBe(10);
    expect(slotsAfterResize({ size: 8, numbering: 'top' }, 6, things)).toEqual({
      error: 'UPS would no longer fit in 6 units',
    });
  });

  it('counts the units taken on each face', () => {
    const contents = rackContents(rack, devices);
    expect(usedUnits(rack, contents.blocks, 'front')).toBe(3);
    expect(usedUnits(rack, contents.blocks, 'rear')).toBe(3);
  });
});
