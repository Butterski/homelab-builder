import { describe, expect, it } from 'vitest';
import type { HardwareNode } from '../../../../types';
import { dropTarget } from './drop';
import { RACK_BODY_TOP, RACK_UNIT_PX, equipmentLeft, RACK_EQUIPMENT_PX, rackSpecOf } from './geometry';

const node = (id: string, type: string, details: Record<string, unknown>, parent?: string) =>
  ({ id, type, name: id, x: 0, y: 0, details, ...(parent ? { parent_id: parent } : {}) }) as unknown as HardwareNode;

const rack = node('rack', 'rack', { rack_size: 12 });
const left = equipmentLeft(rackSpecOf(rack.details), ['front'], 'front');
const middleX = left + RACK_EQUIPMENT_PX[19] / 2;
const rowY = (slot: number) => RACK_BODY_TOP + slot * RACK_UNIT_PX;

describe('dropTarget', () => {
  it('keeps a device grabbed by its name where it is through a wobble of a few pixels', () => {
    const server = node('srv', 'server', { rack_position: 4 }, 'rack');
    const devices = [server];
    // Grabbed 8 px below its top, moved by up to 5 px: still U-row 4.
    for (const dy of [-5, -3, 0, 3, 5]) {
      const drop = dropTarget(rack, devices, { x: middleX, y: rowY(4) + 8 + dy }, { kind: 'device', type: 'server', details: server.details, id: 'srv' }, { anchorY: 8 });
      expect(drop?.slot).toBe(4);
    }
    // Without the anchor (something new), its middle goes to the pointer.
    const fresh = dropTarget(rack, devices, { x: middleX, y: rowY(8) }, { kind: 'device', type: 'server', details: {} });
    expect(fresh?.slot).toBe(7);
  });

  it('puts a small device dropped on the free half beside a half-width device into that half', () => {
    const right = node('m2', 'minipc', { rack_position: 6, rack_half: 'right' }, 'rack');
    const point = { x: middleX - 40, y: rowY(6) + RACK_UNIT_PX / 2 };
    const drop = dropTarget(rack, [right], point, { kind: 'device', type: 'minipc', details: {}, id: 'm1' });
    expect(drop).toMatchObject({ slot: 6, half: 'left', fits: true });
    // A server does not shrink to half the width: it goes to the nearest full-width units.
    const server = dropTarget(rack, [right], point, { kind: 'device', type: 'server', details: {} });
    expect(server).toMatchObject({ half: null, fits: true });
    expect(server?.slot).not.toBe(6);
  });
});
