import { describe, expect, it } from 'vitest';
import { labelTransform, rackCablePath } from './cable-path';
import { rackCableRoute, type MountedEnd } from './rack/cables';
import { mountOf, mountRect, panelHandles, rackBox, rackSpecOf } from './rack/geometry';

const RACK = { x: 400, y: 100 };
const spec = rackSpecOf({ rack_size: 12 });
const width = rackBox(spec, ['front']).width;

/** A switch in slot `slot` of a one-face rack at RACK, cabled at `handle`. */
function switchEnd(slot: number, handle: string): MountedEnd {
  const details = { rack_position: slot, ports: 8 };
  const mount = { ...mountOf('switch', details), slot };
  const panel = mountRect(spec, ['front'], mount)!;
  const found = panelHandles('switch', details, mount, panel).find(entry => entry.id === handle)!;
  return {
    rackId: 'rack',
    rack: { ...RACK, spec, faces: ['front'], strips: [] },
    mount,
    handle: { side: found.side, x: RACK.x + panel.x + found.x, y: RACK.y + panel.y + found.y },
  };
}

describe('rackCablePath', () => {
  it('puts the badge of a cable leaving a rack just outside its edge, reaching away from it', () => {
    const toRight = rackCableRoute(switchEnd(2, 'eth0'), { point: { x: RACK.x + width + 300, y: 600 } });
    const right = rackCablePath(toRight, { path: 'M0 0L1 1', labelX: RACK.x + width + 10, labelY: 500 });
    expect(right).toMatchObject({ labelX: RACK.x + width + 6, align: 'right' });
    expect(labelTransform(right)).toMatch(/^translate\(0%, -50%\)/);

    const toLeft = rackCableRoute({ point: { x: RACK.x - 300, y: 600 } }, switchEnd(2, 'target-0'));
    const left = rackCablePath(toLeft, { path: 'M0 0L1 1', labelX: RACK.x - 10, labelY: 500 });
    expect(left).toMatchObject({ labelX: RACK.x - 6, align: 'left' });
    expect(labelTransform(left)).toMatch(/^translate\(-100%, -50%\)/);
  });

  it('puts the badge of a cable that stays in its rack beside the rack, not over it', () => {
    const inside = rackCableRoute(switchEnd(1, 'eth0'), switchEnd(5, 'target-0'));
    const drawn = rackCablePath(inside, null);
    expect(drawn.labelX < RACK.x || drawn.labelX > RACK.x + width).toBe(true);
  });

  it('leaves the badge of a cable between two cards where React Flow put it', () => {
    const plain = { path: 'M0 0L1 1', labelX: 50, labelY: 60 };
    expect(labelTransform(rackCablePath(null, plain))).toBe('translate(-50%, -50%) translate(50px,60px)');
  });
});
