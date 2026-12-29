import { describe, expect, it } from 'vitest';
import type { LayoutNode } from './types';
import { buildUnits } from './units';
import { mountOf, mountRect, panelHandles, rackBox, rackSpecOf, unitTop } from '../rack/geometry';

const node = (id: string, type: LayoutNode['type'], x: number): LayoutNode => ({
  id,
  type,
  name: id,
  x,
  y: 0,
  width: 200,
  height: 100,
  estimated: false,
  ports: 1,
  spreadPorts: false,
  zoneRoot: false,
});

describe('buildUnits', () => {
  it('anchors a cable on a host NIC on the top edge, 20% across', () => {
    const graph = buildUnits({
      nodes: [node('sw', 'switch', 0), node('nas', 'nas', 400)],
      edges: [{ id: 'e', source: 'sw', target: 'nas', sourceHandle: 'eth0', targetHandle: 'nic-1', medium: 'ethernet' }],
    });
    const end = graph.links[0].to;
    expect(end.side).toBe('top');
    expect(end.at.x).toBe(40);
    expect(end.at.y).toBeLessThan(0);
  });
});

describe('buildUnits with a rack', () => {
  const spec = rackSpecOf({ rack_size: 12 });
  const rack: LayoutNode = { ...node('rack', 'rack', 0), ...rackBox(spec, ['front']), rack: { spec, faces: ['front'] } };
  const mounted = (id: string, type: LayoutNode['type'], slot: number): LayoutNode => {
    const mount = { ...mountOf(type, { ports: 8 }), slot };
    const rect = mountRect(spec, ['front'], mount)!;
    return { ...node(id, type, 0), ...rect, parentId: 'rack', panel: { mount, handles: panelHandles(type, { ports: 8 }, mount, rect) } };
  };

  it('ends a cable to a device in a rack at its exit, and leaves cables inside the rack out', () => {
    const graph = buildUnits({
      nodes: [rack, mounted('sw', 'switch', 1), mounted('srv', 'server', 4), node('pc', 'pc', 600)],
      edges: [
        { id: 'inside', source: 'sw', target: 'srv', sourceHandle: 'eth0', targetHandle: 'target-0', medium: 'ethernet' },
        { id: 'out', source: 'sw', target: 'pc', sourceHandle: 'eth1', targetHandle: 'target-0', medium: 'ethernet' },
      ],
    });
    expect(graph.links.map(link => link.id)).toEqual(['out']);
    const end = graph.links[0].from;
    // An output: drawn above what it feeds. It leaves on either side, at the seam under the switch.
    expect(end).toMatchObject({ unit: 'rack', out: true, port: 1 });
    expect(end.rack?.left.exit).toEqual({ x: 0, y: unitTop(2) });
    expect(end.rack?.right.exit).toEqual({ x: rack.width, y: unitTop(2) });
    // The rack is the box: nothing sticks out.
    expect(graph.units.get('rack')).toMatchObject({ width: rack.width, height: rack.height, nodeDX: 0, nodeDY: 0 });
  });
});
