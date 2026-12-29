import { describe, expect, it } from 'vitest';
import {
  elevationWidth,
  mountOf,
  mountTargetAt,
  panelHandles,
  rackBox,
  rackFaces,
  rackSpecOf,
  RACK_UNIT_PX,
  slotForLowestUnit,
  unitLabel,
  unitsRect,
} from './geometry';
import {
  clashes,
  firstFreeSlot,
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

  it('draws a 42U rack about as tall as two cards, and both faces side by side', () => {
    const rack = rackSpecOf({ rack_size: 42 });
    const front = rackBox(rack, ['front']);
    expect(front.height).toBeLessThan(1200);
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
    expect(left.height).toBe(RACK_UNIT_PX - 2);
  });

  it('turns a pointer into a face, the slot under the middle of the device, and a half', () => {
    const rack = rackSpecOf({ rack_size: 12 });
    const faces = rackFaces(rack, true);
    const rearX = rackBox(rack, faces).width - 20;
    const rowY = (slot: number) => 62 + slot * RACK_UNIT_PX;
    expect(mountTargetAt(rack, faces, { x: 100, y: rowY(5) + 13 }, 1, false)).toEqual({
      face: 'front',
      slot: 5,
      half: null,
    });
    expect(mountTargetAt(rack, faces, { x: rearX, y: rowY(11) }, 2, false)?.slot).toBe(10);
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

describe('rack occupancy', () => {
  const rack = rackSpecOf({ rack_size: 8, rack_show_rear: true });
  const devices = [
    { id: 'sw', name: 'Switch', type: 'switch', details: { rack_position: 0 } },
    { id: 'srv', name: 'Server', type: 'server', details: { rack_position: 2 } },
    { id: 'rear', name: 'Rear switch', type: 'switch', details: { rack_position: 0, rack_face: 'rear' } },
    { id: 'ups', name: 'UPS', type: 'ups', details: {} },
  ];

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
