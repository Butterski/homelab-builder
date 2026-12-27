import { describe, expect, it } from 'vitest';
import type { LayoutNode } from './types';
import { buildUnits } from './units';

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
