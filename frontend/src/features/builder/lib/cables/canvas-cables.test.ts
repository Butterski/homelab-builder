import { Position, type Edge, type ReactFlowStoreApi } from '@xyflow/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { createStore } from 'zustand/vanilla';
import { CanvasCables } from './canvas-cables';

// The stores of a canvas as React Flow fills them once its cards are measured.

interface Card {
  id: string;
  x: number;
  y: number;
  data: Record<string, unknown>;
  ports?: number;
  selected?: boolean;
  dragging?: boolean;
}

const WIDTH = 200;
const HEIGHT = 100;

const handlesOf = (ports: number) => ({
  source: Array.from({ length: ports }, (_, i) => ({ id: `eth${i}`, x: 20 + i * 20, y: HEIGHT, width: 12, height: 9, position: Position.Bottom })),
  target: [{ id: 'target-0', x: 94, y: -9, width: 12, height: 9, position: Position.Top }],
});

function canvasOf(cards: Card[], edges: Edge[]) {
  const handles = new Map(cards.map(card => [card.id, handlesOf(card.ports ?? 1)]));
  const lookup = (list: Card[]) =>
    new Map(
      list.map(card => [
        card.id,
        {
          ...card,
          measured: { width: WIDTH, height: HEIGHT },
          internals: { positionAbsolute: { x: card.x, y: card.y }, handleBounds: handles.get(card.id) },
        },
      ]),
    );
  const nodesStore = createStore(() => ({ nodeLookup: lookup(cards) }));
  const edgesStore = createStore(() => ({ edges }));
  const canvas = new CanvasCables({ nodesStore, edgesStore } as unknown as ReactFlowStoreApi);
  return {
    canvas,
    cableOf: (id: string) => canvas.store.getState().cables.get(id)!,
    setCards: (list: Card[]) => nodesStore.setState({ nodeLookup: lookup(list) }),
    setEdges: (list: Edge[]) => edgesStore.setState({ edges: list }),
  };
}

const edge = (id: string, source: string, port: number, target: string, data: Record<string, unknown> = {}): Edge => ({
  id,
  source,
  sourceHandle: `eth${port}`,
  target,
  targetHandle: 'target-0',
  data: { connection_type: 'ethernet', speed: '1 GbE', ...data },
});

const cards: Card[] = [
  { id: 'sw', x: 300, y: 0, data: { name: 'Switch', type: 'switch' }, ports: 4 },
  { id: 'a', x: 0, y: 300, data: { name: 'NAS', type: 'nas' } },
  { id: 'b', x: 300, y: 300, data: { name: 'Desk', type: 'pc' } },
  { id: 'c', x: 600, y: 300, data: { name: 'Camera', type: 'iot' } },
];
const edges = [edge('1', 'sw', 0, 'a', { speed: '10 GbE' }), edge('2', 'sw', 1, 'b'), edge('3', 'sw', 2, 'c')];

describe('the cables of a canvas', () => {
  let scene: ReturnType<typeof canvasOf>;
  let stop: () => void;
  beforeEach(() => {
    scene = canvasOf(cards, edges);
    stop = scene.canvas.follow('lanes');
  });

  it('run from port to port, as wide as they are fast, and say what is plugged in', () => {
    const fast = scene.cableOf('1');
    expect(fast.points[0]).toEqual({ x: 326, y: 109 });
    expect(fast.points.at(-1)).toEqual({ x: 100, y: 291 });
    expect(fast.look).toMatchObject({ width: 3, text: '10G' });
    expect(scene.cableOf('2').look.text).toBe('');
    expect(fast.ends.map(end => [end.port, end.far, end.farPort])).toEqual([
      ['sw:eth0', 'NAS', 'NIC 1'],
      ['a:target-0', 'Switch', 'eth0'],
    ]);
  });

  it('follow a dragged card at once, and only its own are drawn again', () => {
    const before = scene.cableOf('1');
    scene.setCards(cards.map(card => (card.id === 'c' ? { ...card, x: 700, dragging: true } : card)));
    expect(scene.cableOf('3').points.at(-1)).toEqual({ x: 800, y: 291 });
    expect(scene.cableOf('1')).toBe(before);
    stop();
    scene.setCards(cards);
    expect(scene.cableOf('3').points.at(-1)).toEqual({ x: 800, y: 291 });
  });

  it('keep what is traced when a save gives them new ids', () => {
    scene.canvas.trace({ cable: scene.cableOf('1').key });
    expect([...scene.canvas.store.getState().traced]).toEqual(['1']);
    scene.setEdges(edges.map(entry => ({ ...entry, id: `saved-${entry.id}` })));
    expect([...scene.canvas.store.getState().traced]).toEqual(['saved-1']);
    scene.canvas.trace({ device: 'sw' });
    expect(scene.canvas.store.getState().traced.size).toBe(3);
    scene.canvas.trace({ port: 'sw:eth3' });
    expect(scene.canvas.store.getState().traced.size).toBe(0);
  });

  it('are marked when they or their device are selected', () => {
    scene.setCards(cards.map(card => (card.id === 'b' ? { ...card, selected: true } : card)));
    expect([...scene.canvas.store.getState().marked]).toEqual(['2']);
    scene.setEdges(edges.map(entry => (entry.id === '3' ? { ...entry, selected: true } : entry)));
    expect([...scene.canvas.store.getState().marked].sort()).toEqual(['2', '3']);
  });

  it('leave out what is hidden, and draw both cables of one port when a proposal swaps them', () => {
    scene.setEdges([{ ...edges[0], hidden: true }, edges[1], { ...edges[1], id: 'new', data: { speed: '2.5 GbE' } }]);
    const { cables } = scene.canvas.store.getState();
    expect([...cables.keys()]).toEqual(['2', 'new']);
    expect(scene.cableOf('new').look.text).toBe('2.5G');
    expect(scene.cableOf('new').key).not.toBe(scene.cableOf('2').key);
  });

  it('are tied together in bundles: the first of them draws the thick part, and a bundle is traced as one', () => {
    const wide = [...cards, { id: 'd', x: 900, y: 300, data: { name: 'Doorbell', type: 'iot' } }];
    scene = canvasOf(wide, [...edges, edge('4', 'sw', 3, 'd')]);
    scene.canvas.follow('bundles');
    const [first, last] = [scene.cableOf('3'), scene.cableOf('4')];
    expect(first.bundles).toHaveLength(1);
    expect(first.bundles[0].cables).toEqual([first.key, last.key]);
    expect(first.bundles[0].width).toBeGreaterThan(first.look.width);
    expect(last.bundles).toEqual([]);
    expect(last.path).not.toBe(last.whole);
    scene.canvas.trace({ cables: first.bundles[0].cables });
    expect([...scene.canvas.store.getState().traced]).toEqual(['3', '4']);
    expect(scene.canvas.idsOf(first.bundles[0].cables)).toEqual(['3', '4']);
    // Shown over the others they are a bundle too; one alone is a cable from end to end.
    expect(scene.canvas.linesOf([first, last]).map(({ look }) => look.width)).toEqual([first.bundles[0].width, 1.75, 1.75]);
    expect(scene.canvas.linesOf([last])).toEqual([{ key: '4', d: last.whole, look: last.look }]);
    // A cable nothing happened to is not drawn again.
    scene.setCards(wide.map(card => (card.id === 'a' ? { ...card, x: -40, dragging: true } : card)));
    expect(scene.cableOf('4')).toBe(last);
    // Pulled aside by hand it leaves the bundle.
    scene.setEdges([...edges, edge('4', 'sw', 3, 'd', { bends: [{ x: 0, y: 90 }, { x: 614, y: 90 }] })]);
    expect(scene.cableOf('3').bundles).toEqual([]);
    expect(scene.cableOf('4').hit).toBe(scene.cableOf('4').whole);
  });

  it('go through the corners stored with them, and through those being pulled', () => {
    scene.setEdges([edge('1', 'sw', 0, 'a', { bends: [{ x: 0, y: 90 }, { x: -226, y: 90 }] }), edges[1], edges[2]]);
    const bent = scene.cableOf('1');
    expect(bent.bent).toBe(true);
    expect(bent.points).toContainEqual({ x: 326, y: 199 });
    const corners = [
      { x: 326, y: 150 },
      { x: 100, y: 150 },
    ];
    scene.canvas.bend({ key: bent.key, corners });
    expect(scene.cableOf('1').points).toContainEqual({ x: 326, y: 150 });
    expect(scene.canvas.bendsFor(bent.key, corners)).toEqual([
      { x: 0, y: 41 },
      { x: -226, y: 41 },
    ]);
    scene.canvas.bend(null);
    expect(scene.cableOf('1').points).toContainEqual({ x: 326, y: 199 });
  });
});
