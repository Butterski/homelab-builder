import { describe, expect, it } from 'vitest';
import * as library from '@xyflow/react';
import type { Edge, EdgeChange, Node, NodeChange } from '@xyflow/react';
import { addEdge, applyEdgeChanges, applyNodeChanges } from './flow-changes';

// The copies must do what the installed React Flow does, change for change.

function random(seed: number) {
  let state = seed;
  return () => {
    state = (state * 1103515245 + 12345) % 2 ** 31;
    return state / 2 ** 31;
  };
}

const nodes = (count: number): Node[] =>
  Array.from({ length: count }, (_, i) => ({ id: `n${i}`, position: { x: i * 10, y: 0 }, data: { i } }));

function nodeChanges(rand: () => number, ids: string[]): NodeChange[] {
  const changes: NodeChange[] = [];
  const pick = () => ids[Math.floor(rand() * ids.length)];
  for (let i = 0; i < 12; i++) {
    const roll = rand();
    if (roll < 0.2) changes.push({ type: 'select', id: pick(), selected: rand() < 0.5 });
    else if (roll < 0.4) changes.push({ type: 'position', id: pick(), position: { x: rand() * 100, y: rand() * 100 }, dragging: rand() < 0.5 });
    else if (roll < 0.55)
      changes.push({
        type: 'dimensions',
        id: pick(),
        dimensions: { width: 100 + i, height: 50 + i },
        setAttributes: ([true, 'width', 'height', undefined] as const)[Math.floor(rand() * 4)],
        resizing: rand() < 0.5,
      });
    else if (roll < 0.65) changes.push({ type: 'remove', id: pick() });
    else if (roll < 0.75) changes.push({ type: 'replace', id: pick(), item: { id: 'r', position: { x: 1, y: 2 }, data: {} } });
    else if (roll < 0.9) changes.push({ type: 'add', id: `a${i}`, item: { id: `a${i}`, position: { x: 0, y: 0 }, data: {} } });
    else if (roll < 0.94) changes.push({ type: 'data', id: pick(), data: { seen: i }, replace: rand() < 0.5 });
    else if (roll < 0.97) changes.push({ type: 'update', id: pick(), item: { hidden: true } });
    else changes.push({ type: 'position', id: pick() });
  }
  return changes;
}

describe('flow-changes', () => {
  it('applies node changes like React Flow', () => {
    for (let seed = 1; seed <= 300; seed++) {
      const rand = random(seed);
      const before = nodes(8);
      const changes = nodeChanges(rand, before.map(node => node.id));
      expect(applyNodeChanges(changes, before), `seed ${seed}`).toEqual(
        new library.NodeChangeset(changes).applyTo(before),
      );
    }
  });

  it('keeps elements without changes as the same objects', () => {
    const before = nodes(3);
    const after = applyNodeChanges([{ type: 'select', id: 'n1', selected: true }], before);
    expect(after[0]).toBe(before[0]);
    expect(after[1]).not.toBe(before[1]);
  });

  it('applies edge changes like React Flow', () => {
    const edges: Edge[] = [
      { id: 'e1', source: 'a', target: 'b' },
      { id: 'e2', source: 'b', target: 'c' },
      { id: 'e3', source: 'c', target: 'd' },
    ];
    const changes: EdgeChange[] = [
      { type: 'select', id: 'e1', selected: true },
      { type: 'remove', id: 'e2' },
      { type: 'replace', id: 'e3', item: { id: 'e3', source: 'c', target: 'e' } },
      { type: 'add', id: 'e4', item: { id: 'e4', source: 'd', target: 'e' } },
    ];
    expect(applyEdgeChanges(changes, edges)).toEqual(new library.EdgeChangeset(changes).applyTo(edges));
  });

  it('adds a cable like React Flow, and never one that is there already', () => {
    const edges: Edge[] = [{ id: 'e1', source: 'a', sourceHandle: 'eth0', target: 'b', targetHandle: 'target-0' }];
    const cases = [
      { source: 'a', sourceHandle: 'eth0', target: 'b', targetHandle: 'target-0' },
      { source: 'a', sourceHandle: 'eth1', target: 'b', targetHandle: 'target-0' },
      { source: 'a', sourceHandle: null, target: 'c', targetHandle: null },
      { id: 'mine', source: 'c', target: 'd', type: 'custom', data: { speed: '1 GbE' } },
      { source: '', sourceHandle: null, target: 'd', targetHandle: null },
    ];
    for (const params of cases) {
      expect(addEdge(params as Edge, edges)).toEqual(library.addEdge(params as Edge, edges));
    }
  });
});
