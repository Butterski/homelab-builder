import { describe, expect, it } from 'vitest';
import type { HardwareNode } from '../../../types';
import { buildPowerWatts, heatBtuPerHour } from './power-totals';

const node = (extra: Partial<HardwareNode>): HardwareNode =>
  ({ id: 'n', type: 'server', name: 'n', x: 0, y: 0, ...extra }) as HardwareNode;

describe('power totals', () => {
  it('sums nodes and their components; a quantity is already in the stored draw', () => {
    const nodes = [
      node({
        power_draw: 50,
        internal_components: [
          { id: 'd', type: 'disk', name: 'disk', power_draw: 6, details: { inventory_quantity: 3 } },
          { id: 'g', type: 'gpu', name: 'gpu', power_draw: 100 },
        ] as HardwareNode['internal_components'],
      }),
      node({ id: 'm', power_draw: 20 }),
    ];
    expect(buildPowerWatts(nodes)).toBe(176);
  });

  it('turns watts into BTU/h', () => {
    expect(heatBtuPerHour(100)).toBe(341);
    expect(heatBtuPerHour(0)).toBe(0);
  });
});
