import { describe, expect, it } from 'vitest';
import { classicMountRect, classicRackBox, mountRect, rackBox } from '../../builder/lib/rack/geometry';
import { galleryPicture } from './gallery-picture';

describe('galleryPicture', () => {
  it('draws a rack at its size and every device at its unit, as the canvas does', () => {
    const picture = galleryPicture({
      nodes: [
        { id: 'rack', type: 'rack', x: 100, y: 50, rack: { size: 12, width: 10, faces: ['front', 'rear'], style: 'elevation' } },
        {
          id: 'server',
          type: 'server_v2',
          // Stored positions are stale; the mount says where it is.
          x: 0,
          y: 0,
          parent_id: 'rack',
          mount: { slot: 2, units: 2, face: 'front', half: null, side: null },
        },
        {
          id: 'pi',
          type: 'sbc',
          x: 0,
          y: 0,
          parent_id: 'rack',
          mount: { slot: 0, units: 1, face: 'rear', half: 'right', side: null },
        },
        // No unit yet: it goes in at the bottom, where the canvas puts it.
        { id: 'ups', type: 'ups', x: 0, y: 0, parent_id: 'rack', mount: { slot: null, units: 2, face: 'front', half: null, side: null } },
      ],
      edges: [{ source: 'server', target: 'pi', type: 'ethernet' }],
    });
    const cards = new Map(picture?.cards.map(card => [card.nodeId, card]));
    const rack = cards.get('rack')!;
    const spec = { width: 10 as const };
    const faces = ['front', 'rear'] as const;

    expect({ width: rack.width, height: rack.height }).toEqual(rackBox({ size: 12, width: 10 }, faces));
    const expectAt = (id: string, mount: Parameters<typeof mountRect>[2]) => {
      const rect = mountRect(spec, faces, mount)!;
      expect(cards.get(id), id).toMatchObject({ x: rack.x + rect.x, y: rack.y + rect.y, width: rect.width, height: rect.height });
    };
    expectAt('server', { slot: 2, units: 2, face: 'front', half: null, depth: 'full', side: null });
    expectAt('pi', { slot: 0, units: 1, face: 'rear', half: 'right', depth: 'half', side: null });
    expectAt('ups', { slot: 10, units: 2, face: 'front', half: null, depth: 'full', side: null });
  });

  it('draws a classic rack at its classic size, its cards in their rows', () => {
    const picture = galleryPicture({
      nodes: [
        { id: 'old', type: 'rack', x: 0, y: 0, rack: { size: 8, width: 19, faces: ['front'], style: 'classic' } },
        { id: 'srv', type: 'server_v2', x: 28, y: 0, parent_id: 'old', mount: { slot: 1, units: 2, face: 'front', half: null, side: null } },
        // No row stored: the card stands where its stored y puts it, the fourth row.
        { id: 'ups', type: 'ups', x: 28, y: 40 + 3 * 90 + 20, parent_id: 'old', mount: { slot: null, units: 4, face: 'front', half: null, side: null } },
      ],
      edges: [],
    });
    const cards = new Map(picture?.cards.map(card => [card.nodeId, card]));
    const rack = cards.get('old')!;

    expect({ width: rack.width, height: rack.height }).toEqual(classicRackBox(8));
    for (const [id, slot, units] of [['srv', 1, 2], ['ups', 3, 4]] as const) {
      const rect = classicMountRect(slot, units);
      expect(cards.get(id), id).toMatchObject({ x: rack.x + rect.x, y: rack.y + rect.y, width: rect.width, height: rect.height });
    }
  });
});
