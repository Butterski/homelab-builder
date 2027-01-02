import { describe, expect, it } from 'vitest';
import { cable, card, randomNetwork } from '../../testing/networks';
import { computeLayout, withPositions } from '../layout';
import type { LayoutGraph, Point } from '../layout/types';
import { bundlesOf, byBundle, type BundlePiece, type Solo } from './bundles';
import { bundleWidth } from './distances';
import type { LaidCable } from './drawing';
import { laneCrossings, routableCanvas } from './measure';
import { CableRouter } from './router';

/** A line of the drawing: a cable on its own, or a piece of a bundle. */
interface Line {
  bundle: string;
  cables: readonly string[];
  points: readonly Point[];
  width: number;
}

const arranged = (graph: LayoutGraph, cables: 'lanes' | 'bundles', style: 'hierarchy' | 'compact' = 'hierarchy') =>
  withPositions(graph, computeLayout(graph, { style, cables }).positions);

function drawn(graph: LayoutGraph) {
  const canvas = routableCanvas(graph, 'bundles');
  const routes = new CableRouter().route(canvas.cables, canvas.boxes);
  const ids = new Map(canvas.cables.flatMap(({ key, bundle }) => (bundle ? [[key, bundle] as const] : [])));
  const laid = canvas.cables.map(({ key, ports }): LaidCable => ({ key, ports, points: routes.get(key)!, width: 2, low: false }));
  const lines = [...byBundle(laid, ids, () => false)].flatMap(([bundle, members]): Line[] => {
    const { solos, pieces } = bundlesOf(members);
    return [
      ...[...solos].flatMap(([key, own]) => own.map((solo: Solo) => ({ bundle, cables: [key], points: solo.own, width: solo.width }))),
      ...[...pieces.values()].flat().map((piece: BundlePiece) => ({ bundle, cables: piece.cables, points: piece.points, width: piece.width })),
    ];
  });
  return { canvas, laid, lines, ids };
}

const between = (value: number, a: number, b: number) => value >= Math.min(a, b) - 0.1 && value <= Math.max(a, b) + 0.1;
const holds = ({ points }: Line, { x, y }: Point) =>
  points.some((q, i) => i > 0 && between(x, points[i - 1].x, q.x) && between(y, points[i - 1].y, q.y));

const line = (key: string, ...points: Array<[number, number]>): LaidCable => ({
  key,
  points: points.map(([x, y]) => ({ x, y })),
  width: 2,
  low: false,
  ports: [key],
});

describe('cables in bundles', () => {
  it('are one line where they run together, thicker for more of them, and come out one by one', () => {
    const { solos, pieces } = bundlesOf([
      line('a', [0, 0], [0, 20], [300, 20], [300, 90]),
      line('b', [10, 0], [10, 20], [200, 20], [200, 90]),
      line('c', [20, 0], [20, 20], [100, 20], [100, 90]),
    ]);
    const all = [...pieces.values()].flat().map(({ cables, points, width }) => [cables.join(''), points[0].x, points.at(-1)!.x, width]);
    expect(all).toEqual([
      ['ab', 10, 20, bundleWidth(2)],
      ['abc', 20, 100, bundleWidth(3)],
      ['ab', 100, 200, bundleWidth(2)],
    ]);
    expect(bundleWidth(3)).toBeGreaterThan(bundleWidth(2));
    // Each is drawn a little way into the bundle, and takes the pointer only outside of it.
    const [into, out] = solos.get('c')!;
    expect(into.own).toEqual([{ x: 20, y: 0 }, { x: 20, y: 20 }]);
    expect(out.points[0]).toEqual({ x: 86, y: 20 });
    expect(out.own).toEqual([{ x: 100, y: 20 }, { x: 100, y: 90 }]);
  });

  it('goes round a corner in one piece', () => {
    const { solos, pieces } = bundlesOf([
      line('a', [0, 0], [100, 0], [100, 80], [160, 80]),
      line('b', [0, 0], [100, 0], [100, 60], [40, 60]),
    ]);
    expect([...pieces.values()].flat().map(piece => piece.points)).toEqual([[{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 60 }]]);
    expect(solos.get('b')!.map(solo => solo.own)).toEqual([[{ x: 100, y: 60 }, { x: 40, y: 60 }]]);
  });

  it('ties the cables of a hub together, power apart from data, and leaves radio links out', () => {
    const graph: LayoutGraph = {
      nodes: [card('hub', 'switch', { ports: 12 }), ...Array.from({ length: 12 }, (_, i) => card(`d${i}`, 'pc', { height: 80 }))],
      edges: Array.from({ length: 12 }, (_, i) => cable('hub', `d${i}`, i)),
    };
    const { lines, ids } = drawn(arranged(graph, 'bundles'));
    expect(new Set(ids.values())).toEqual(new Set(['hub|data']));
    const tied = lines.filter(({ cables }) => cables.length > 1);
    // All of it on one height: one bundle to each side.
    expect(new Set(tied.flatMap(({ points }) => points.map(point => point.y))).size).toBe(1);
    expect(Math.max(...tied.map(({ cables }) => cables.length))).toBeGreaterThan(4);
    const ap: LayoutGraph = {
      nodes: [card('ap', 'access_point'), card('tv', 'pc'), card('phone', 'pc')],
      edges: [cable('ap', 'tv', 0), cable('ap', 'phone', 0)].map(edge => ({ ...edge, medium: 'wireless' as const })),
    };
    expect(drawn(arranged(ap, 'bundles')).ids.size).toBe(0);
  });

  it('keeps its promises on arranged networks of 5 to 120 devices', () => {
    let [lanes, bundles] = [0, 0];
    for (let seed = 1; seed <= 40; seed++) {
      const graph = randomNetwork(seed, 5 + ((seed * 37) % 116));
      const style = seed % 2 ? 'hierarchy' : 'compact';
      const placed = arranged(graph, 'bundles', style);
      const { canvas, laid, lines } = drawn(placed);
      for (const { key, points } of laid) {
        const own = lines.filter(({ cables }) => cables.includes(key));
        points.slice(1).forEach((q, i) => {
          const p = points[i];
          for (const share of [0.1, 0.5, 0.9]) {
            const place = { x: p.x + (q.x - p.x) * share, y: p.y + (q.y - p.y) * share };
            expect(own.some(entry => holds(entry, place)), `seed ${seed}: ${key} is missing at ${place.x}, ${place.y}`).toBe(true);
          }
        });
      }
      const ends = new Map(canvas.cables.map(({ key, a, b }) => [key, [a.box, b.box]]));
      for (const { cables, points, width } of lines) {
        const half = width / 2;
        points.slice(1).forEach((q, i) => {
          const p = points[i];
          const level = Math.abs(p.y - q.y) < 0.01;
          const [dx, dy] = level ? [0, half] : [half, 0];
          const hit = canvas.boxes.find(
            box =>
              !cables.some(key => ends.get(key)!.includes(box.id)) &&
              Math.max(p.x, q.x) + dx > box.x &&
              Math.min(p.x, q.x) - dx < box.x + box.width &&
              Math.max(p.y, q.y) + dy > box.y &&
              Math.min(p.y, q.y) - dy < box.y + box.height,
          );
          expect(hit?.id, `seed ${seed}: ${cables.join()} runs into a card`).toBeUndefined();
        });
      }
      lanes += laneCrossings(arranged(graph, 'lanes', style));
      bundles += laneCrossings(placed, 'bundles');
    }
    expect(bundles).toBeLessThan(lanes);
  });
});
