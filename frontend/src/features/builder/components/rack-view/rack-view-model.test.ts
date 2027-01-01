import { describe, expect, it } from 'vitest';
import { rackSpecOf } from '../../lib/rack/geometry';
import { rackContents } from '../../lib/rack/occupancy';
import { takenText, viewLayout } from './rack-view-model';

// The zoom the rack view opens at: never smaller than the canvas draws a rack.
describe('viewLayout, opening (overview)', () => {
  const spec = rackSpecOf({ rack_size: 24 });

  it('fits the width, at most 100%, when the whole rack would be smaller than 0.9×', () => {
    // 1440×900: the pane is about 640 × 600, a 24U rack 908 px tall.
    const layout = viewLayout('auto', { fit: 'overview' }, spec, ['front'], { width: 640, height: 600 });
    expect(layout.fit).toBe('width');
    expect(layout.zoom).toBe(1);
  });

  it('fits the height when the whole rack shows at 0.9× or more', () => {
    const layout = viewLayout('auto', { fit: 'overview' }, spec, ['front'], { width: 640, height: 1100 });
    expect(layout.fit).toBe('height');
    expect(layout.zoom).toBeGreaterThanOrEqual(0.9);
  });

  it('fits the width on a phone, where the height fit would overflow it', () => {
    const twelve = rackSpecOf({ rack_size: 12 });
    const layout = viewLayout('auto', { fit: 'overview' }, twelve, ['front'], { width: 390, height: 560 });
    expect(layout.fit).toBe('width');
    expect(layout.zoom).toBeCloseTo((390 - 32) / 472, 5);
  });

  it('fits the width below 100% when the pane is narrower than the rack', () => {
    const layout = viewLayout('auto', { fit: 'overview' }, spec, ['front'], { width: 420, height: 600 });
    expect(layout.zoom).toBeCloseTo((420 - 32) / 472, 5);
  });
});

describe('takenText', () => {
  const spec = rackSpecOf({ rack_size: 12 });
  const contents = rackContents(spec, [
    { id: 'pve', name: 'Proxmox 1', type: 'server_v2', details: { rack_position: 2 } },
    { id: 'sw', name: 'Core switch', type: 'switch', details: { rack_position: 0 } },
  ]);

  it('names what takes the unit on its own face', () => {
    expect(takenText(spec, contents, { face: 'front', slot: 0, column: 'left' })).toBe('U12 is taken by Core switch: choose a free unit.');
  });

  it('names a full-depth device seen from the rear', () => {
    expect(takenText(spec, contents, { face: 'rear', slot: 3, column: 'right' })).toBe(
      'U9 is taken by Proxmox 1 (full depth): choose a free unit.',
    );
  });
});
