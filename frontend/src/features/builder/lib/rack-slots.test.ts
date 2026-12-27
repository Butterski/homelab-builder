import { describe, expect, it } from 'vitest';
import type { HardwareNode } from '../../../types';
import { freeRackSlot, rackFills } from './rack-slots';

const rack: HardwareNode = { id: 'rack', type: 'rack', name: 'Rack', x: 0, y: 0, details: { rack_size: 6 } };
const mounted = (id: string, type: HardwareNode['type'], slot: number): HardwareNode => ({
  id,
  type,
  name: id,
  x: 28,
  y: 40 + slot * 90,
  parent_id: 'rack',
  details: { rack_position: slot },
});

describe('freeRackSlot', () => {
  // A 2U server in slots 0-1 and a 4U UPS dropped onto slot 1.
  const nodes = [rack, mounted('server', 'server', 0)];

  it('moves a device dropped onto another to the nearest slot where it fits', () => {
    expect(freeRackSlot(nodes, rack, null, 1, 4)).toBe(2);
  });

  it('keeps a free slot and lets a device keep its own place', () => {
    expect(freeRackSlot(nodes, rack, null, 2, 4)).toBe(2);
    expect(freeRackSlot(nodes, rack, 'server', 0, 2)).toBe(0);
  });

  it('keeps the wanted slot when the rack has no room', () => {
    expect(freeRackSlot([rack, mounted('ups', 'ups', 0)], rack, null, 3, 4)).toBe(3);
  });
});

describe('rackFills', () => {
  it('adds up the units and the heat of the devices in each rack', () => {
    const server = { ...mounted('server', 'server', 0), power_draw: 100 };
    const ups = { ...mounted('ups', 'ups', 2), power_draw: 10, internal_components: [{ id: 'd', type: 'disk' as const, name: 'Disk', power_draw: 0 }] };
    const loose: HardwareNode = { id: 'pc', type: 'pc', name: 'PC', x: 0, y: 0, power_draw: 50 };
    expect(rackFills([rack, server, ups, loose]).get('rack')).toEqual({ usedU: 6, heatBtu: Math.round(110 * 3.412) });
    expect(rackFills([rack]).get('rack')).toBeUndefined();
  });
});
