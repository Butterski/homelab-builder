import { describe, expect, it } from 'vitest';
import { rackHeightPx } from '../../builder/components/rack-node-constants';
import { galleryPicture } from './gallery-picture';

describe('galleryPicture', () => {
  it('draws a rack as tall as the devices in it, not at the default 24 units', () => {
    const picture = galleryPicture({
      nodes: [
        { id: 'rack', type: 'rack', x: 0, y: 0 },
        { id: 'server', type: 'server_v2', x: 28, y: 40, parent_id: 'rack' },
        // A 4U UPS in slot 2 ends at the sixth unit.
        { id: 'ups', type: 'ups', x: 28, y: 220, parent_id: 'rack' },
      ],
      edges: [],
    });
    const rack = picture?.cards.find(card => card.nodeId === 'rack');
    expect(rack?.height).toBe(rackHeightPx(6));
  });
});
