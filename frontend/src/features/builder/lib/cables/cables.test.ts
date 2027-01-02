import { describe, expect, it } from 'vitest';
import { card, cable, randomNetwork } from '../../testing/networks';
import { computeLayout, withPositions } from '../layout';
import { placeLink } from '../layout/metrics';
import { buildForest } from '../layout/structure';
import type { LayoutGraph, LayoutStyle, Point } from '../layout/types';
import { buildUnits } from '../layout/units';
import { CLEAR, type CableEnd } from './around';
import { bendsOf, bentRoute, cornersOf, withRunMoved } from './bends';
import type { Box } from './box-grid';
import { cutsOf, middleOf, pathOf, runAt, type LaidCable } from './drawing';
import { spreadExits, type CableWithLegs } from './exits';
import { CableRouter, cableKey, type RouterCable } from './router';

// ─── A canvas as the router sees it ──────────────────────────────────────────

interface Canvas {
  boxes: Box[];
  cables: RouterCable[];
  /** Cables of the tree: the layout keeps those from crossing. */
  tree: Set<string>;
}

/** The cards and cables of a graph where they stand, as `plan.ts` reads them from the canvas. */
function canvasOf(graph: LayoutGraph): Canvas {
  const units = buildUnits(graph);
  const { tree } = buildForest(units);
  const at = new Map(units.order.map(id => [id, { x: units.units.get(id)!.x, y: units.units.get(id)!.y }]));
  const legged: Array<CableWithLegs & Pick<RouterCable, 'key' | 'ports'> & { id: string }> = units.links.map(link => {
    const { from, to } = placeLink(link, at);
    const end = (placed: typeof from, unit: string): CableEnd => ({ ...placed.point, side: placed.side, box: unit, width: 12 });
    const ports = [`${link.from.node}:${link.from.handle}`, `${link.to.node}:${link.to.handle}`] as const;
    return {
      id: link.id,
      key: cableKey(ports),
      ports,
      a: end(from, link.from.unit),
      b: end(to, link.to.unit),
      from: from.leg,
      to: to.leg.toReversed(),
    };
  });
  spreadExits(legged);
  return {
    boxes: units.order.map(id => {
      const { width, height } = units.units.get(id)!;
      return { id, ...at.get(id)!, width, height };
    }),
    cables: legged.map(({ key, ports, a, b }) => ({ key, ports, a, b })),
    tree: new Set(legged.filter(link => tree.has(link.id)).map(link => link.key)),
  };
}

const arranged = (graph: LayoutGraph, style: LayoutStyle = 'hierarchy') =>
  canvasOf(withPositions(graph, computeLayout(graph, { style, cables: 'lanes' }).positions));

const routesOf = ({ cables, boxes }: Canvas) => new CableRouter().route(cables, boxes);

interface Run {
  key: string;
  level: boolean;
  at: number;
  from: number;
  to: number;
}

const runsOf = (routes: ReadonlyMap<string, readonly Point[]>): Run[] =>
  [...routes].flatMap(([key, points]) =>
    points.slice(1).map((q, i): Run => {
      const p = points[i];
      const level = Math.abs(p.y - q.y) < 0.01;
      expect(level || Math.abs(p.x - q.x) < 0.01, `${key}: a run is neither level nor upright`).toBe(true);
      const [m, n] = level ? [p.x, q.x] : [p.y, q.y];
      return { key, level, at: level ? p.y : p.x, from: Math.min(m, n), to: Math.max(m, n) };
    }),
  );

/** Two Wi-Fi clients of one radio start at the same point: there they have to share a line. */
const sharePort = (a: Run, b: Run) => a.key.split('>').some(end => b.key.split('>').includes(end));

/** Runs of two cables that lie on one line, closer than an eye can tell apart. */
function onOneLine(runs: Run[]): Array<[Run, Run]> {
  const sorted = runs.toSorted((a, b) => a.at - b.at);
  const found: Array<[Run, Run]> = [];
  for (let i = 0; i < sorted.length; i++) {
    for (let j = i + 1; j < sorted.length && sorted[j].at - sorted[i].at < 2; j++) {
      const [a, b] = [sorted[i], sorted[j]];
      if (a.level !== b.level || a.key === b.key || sharePort(a, b)) continue;
      if (Math.min(a.to, b.to) - Math.max(a.from, b.from) > 8) found.push([a, b]);
    }
  }
  return found;
}

/** Cards a cable runs through or closer to than it should. */
function throughCards(runs: Run[], { boxes, cables }: Canvas): string[] {
  const own = new Map(cables.map(({ key, a, b }) => [key, [a.box, b.box]]));
  return runs.flatMap(run =>
    boxes
      .filter(box => {
        const room = own.get(run.key)!.includes(box.id) ? -1 : CLEAR - 0.01;
        const [x1, x2, y1, y2] = run.level ? [run.from, run.to, run.at, run.at] : [run.at, run.at, run.from, run.to];
        return x2 > box.x - room && x1 < box.x + box.width + room && y2 > box.y - room && y1 < box.y + box.height + room;
      })
      .map(box => `${run.key} at ${box.id}`),
  );
}

function crossings(runs: Run[]): Array<[string, string]> {
  const level = runs.filter(run => run.level);
  return runs
    .filter(run => !run.level)
    .flatMap(tall =>
      level
        .filter(
          flat =>
            flat.key !== tall.key &&
            !sharePort(flat, tall) &&
            tall.at > flat.from + 1 &&
            tall.at < flat.to - 1 &&
            flat.at > tall.from + 1 &&
            flat.at < tall.to - 1,
        )
        .map((flat): [string, string] => [tall.key, flat.key]),
    );
}

const seeds = Array.from({ length: 40 }, (_, i) => i + 1);
const networkOf = (seed: number) => randomNetwork(seed, 5 + ((seed * 37) % 116));

// ─────────────────────────────────────────────────────────────────────────────

describe('cables in lanes', () => {
  it('fans the ports of a hub out without one crossing, each cable on a line of its own', () => {
    const count = 16;
    const graph: LayoutGraph = {
      nodes: [card('hub', 'switch', { ports: count }), ...Array.from({ length: count }, (_, i) => card(`d${i}`, 'pc', { height: 80 }))],
      edges: Array.from({ length: count }, (_, i) => cable('hub', `d${i}`, i)),
    };
    for (const style of ['hierarchy', 'compact'] as const) {
      const canvas = arranged(graph, style);
      const runs = runsOf(routesOf(canvas));
      expect(onOneLine(runs)).toEqual([]);
      expect(crossings(runs)).toEqual([]);
      expect(throughCards(runs, canvas)).toEqual([]);
      // Lanes of one direction keep their distance.
      const lanes = runs.filter(run => run.level).toSorted((a, b) => a.at - b.at);
      for (const [i, a] of lanes.entries()) {
        for (const b of lanes.slice(i + 1)) {
          if (Math.min(a.to, b.to) - Math.max(a.from, b.from) > 1) expect(b.at - a.at).toBeGreaterThan(5.9);
        }
      }
    }
  });

  it('keeps its promises on arranged networks of 5 to 120 devices', () => {
    for (const seed of seeds) {
      const canvas = arranged(networkOf(seed), seed % 2 ? 'hierarchy' : 'compact');
      const routes = routesOf(canvas);
      const runs = runsOf(routes);
      expect(routes.size, `seed ${seed}`).toBe(canvas.cables.length);
      expect(throughCards(runs, canvas), `seed ${seed}: a cable runs into a card`).toEqual([]);
      const isTree = (...keys: string[]) => keys.every(key => canvas.tree.has(key));
      expect(
        onOneLine(runs).filter(([a, b]) => isTree(a.key, b.key)),
        `seed ${seed}: two cables of the tree on one line`,
      ).toEqual([]);
      expect(
        crossings(runs).filter(([a, b]) => isTree(a, b)),
        `seed ${seed}: two cables of the tree cross`,
      ).toEqual([]);
    }
  });
});

describe('while a card is dragged', () => {
  const graph = randomNetwork(11, 60);
  const canvas = arranged(graph);
  const shifted = (id: string, dx: number, dy: number): Canvas => {
    const move = (end: CableEnd) => (end.box === id ? { ...end, x: end.x + dx, y: end.y + dy } : end);
    return {
      ...canvas,
      boxes: canvas.boxes.map(box => (box.id === id ? { ...box, x: box.x + dx, y: box.y + dy } : box)),
      cables: canvas.cables.map(cable => ({ ...cable, a: move(cable.a), b: move(cable.b) })),
    };
  };
  const cards = canvas.boxes.filter(box => box.id !== 'rack').map(box => box.id);

  it('ends on the same drawing as a canvas that was just opened', () => {
    for (const id of cards.slice(0, 12)) {
      const router = new CableRouter();
      router.route(canvas.cables, canvas.boxes);
      let now = canvas;
      for (const step of [1, 4, 9, 15]) {
        now = shifted(id, step * 40, step * 17);
        router.route(now.cables, now.boxes, true);
      }
      expect(Object.fromEntries(router.route(now.cables, now.boxes)), id).toEqual(Object.fromEntries(routesOf(now)));
      expect(Object.fromEntries(router.route(canvas.cables, canvas.boxes)), `${id} put back`).toEqual(
        Object.fromEntries(routesOf(canvas)),
      );
    }
  });

  it('hands out the same array for a cable nothing happened to', () => {
    const router = new CableRouter();
    const before = router.route(canvas.cables, canvas.boxes);
    expect([...router.route(canvas.cables, canvas.boxes)].every(([key, points]) => before.get(key) === points)).toBe(true);
    const now = shifted(cards[cards.length - 1], 12, 0);
    const after = router.route(now.cables, now.boxes, true);
    const changed = [...after].filter(([key, points]) => before.get(key) !== points);
    expect(changed.length).toBeGreaterThan(0);
    expect(changed.length).toBeLessThan(canvas.cables.length / 2);
  });

  it('goes around a card put in its way', () => {
    const end = (x: number, y: number, side: CableEnd['side'], box: string): CableEnd => ({ x, y, side, box, width: 12 });
    const cables: RouterCable[] = [
      { key: 'a:eth0>b:target-0', ports: ['a:eth0', 'b:target-0'], a: end(100, 100, 'bottom', 'a'), b: end(100, 600, 'top', 'b') },
    ];
    const boxes: Box[] = [
      { id: 'a', x: 0, y: 0, width: 200, height: 100 },
      { id: 'b', x: 0, y: 600, width: 200, height: 100 },
      { id: 'c', x: 400, y: 300, width: 200, height: 100 },
    ];
    const router = new CableRouter();
    expect(router.route(cables, boxes).get(cables[0].key)).toHaveLength(2);
    const inTheWay = boxes.map(box => (box.id === 'c' ? { ...box, x: 0 } : box));
    const around = router.route(cables, inTheWay, true);
    expect(throughCards(runsOf(around), { boxes: inTheWay, cables, tree: new Set() })).toEqual([]);
    expect(router.route(cables, boxes).get(cables[0].key)).toHaveLength(2);
  });
});

describe('cables that leave a rack', () => {
  it('get a height of their own, and none crosses another', () => {
    const leaves = Array.from({ length: 5 }, (_, i): CableWithLegs => ({
      a: { x: 500, y: 300, side: 'right', box: 'rack' },
      b: { x: 700 + i * 100, y: i % 2 ? 100 : 500, side: i % 2 ? 'bottom' : 'top', box: `d${i}` },
      from: [
        { x: 300, y: 280 },
        { x: 300, y: 300 },
        { x: 500, y: 300 },
      ],
      to: [],
    }));
    spreadExits(leaves);
    const heights = leaves.map(({ a }) => a.y);
    expect(heights.toSorted((a, b) => a - b)).toEqual([290, 295, 300, 305, 310]);
    // Up: the nearest highest. Down: the nearest lowest.
    expect(heights[1]).toBeLessThan(heights[3]);
    expect(heights[0]).toBeGreaterThan(heights[2]);
    expect(heights[2]).toBeGreaterThan(heights[4]);
    for (const { a, from } of leaves) expect(from.map(point => point.y)).toEqual([280, a.y, a.y]);
  });
});

describe('a cable bent by hand', () => {
  const a: CableEnd = { x: 100, y: 100, side: 'bottom', box: 'a', width: 12 };
  const b: CableEnd = { x: 400, y: 500, side: 'top', box: 'b', width: 12 };
  const route: Point[] = [a, { x: 100, y: 300 }, { x: 400, y: 300 }, b].map(({ x, y }) => ({ x, y }));

  it('keeps its bends when the devices move, and ends at their ports', () => {
    const corners = withRunMoved(route, 2, 60);
    expect(corners).toEqual([
      { x: 100, y: 360 },
      { x: 400, y: 360 },
    ]);
    const bends = bendsOf(a, corners);
    const moved = { ...a, x: 160, y: 120 };
    expect(bentRoute(moved, b, cornersOf(moved, bends))).toEqual([
      { x: 160, y: 120 },
      { x: 160, y: 380 },
      { x: 400, y: 380 },
      { x: 400, y: 500 },
    ]);
  });

  it('steps out of a port when the run at the port is pulled', () => {
    const pulled = bentRoute(a, b, withRunMoved(route, 1, -40));
    expect(pulled?.[0]).toEqual({ x: 100, y: 100 });
    expect(pulled).toContainEqual({ x: 60, y: 112 });
    expect(runsOf(new Map([['k', pulled!]])).length).toBeGreaterThan(3);
    expect(bentRoute(a, b, withRunMoved(route, 3, 40))?.at(-1)).toEqual({ x: 400, y: 500 });
  });

  it('gives its bends up when they no longer fit the ports', () => {
    const corners = withRunMoved(route, 2, 60);
    expect(bentRoute({ ...a, side: 'right' }, { ...b, side: 'left' }, corners)).toBeNull();
    const router = new CableRouter();
    const cable: RouterCable = { key: 'a>b', ports: ['a', 'b'], a, b, corners };
    expect(router.route([cable], []).get('a>b')).toContainEqual({ x: 100, y: 360 });
    expect(router.route([{ ...cable, corners: [] }], []).get('a>b')).toContainEqual({ x: 100, y: 112 });
  });
});

describe('drawing', () => {
  const laid = (key: string, points: Point[], low = false): LaidCable => {
    const [from, to] = key.split('>');
    return { key, points, width: 2, low, ports: [from, to] };
  };
  const level = [
    { x: 0, y: 50 },
    { x: 100, y: 50 },
  ];
  const upright = [
    { x: 40, y: 0 },
    { x: 40, y: 100 },
  ];

  it('leaves a hole in the level cable where an upright one crosses it', () => {
    const cuts = cutsOf([laid('a>b', level), laid('c>d', upright)]);
    expect([...cuts.keys()]).toEqual(['a>b']);
    expect(pathOf(level, cuts.get('a>b'))).toBe('M0 50L37 50M43 50L100 50');
    expect(pathOf(level.toReversed(), cuts.get('a>b'))).toBe('M100 50L43 50M37 50L0 50');
  });

  it('runs power under the network either way, and never cuts cables of one port apart', () => {
    expect([...cutsOf([laid('a>b', level), laid('c>d', upright, true)]).keys()]).toEqual(['c>d']);
    expect(cutsOf([laid('ap>b', level), laid('ap>d', upright)]).size).toBe(0);
  });

  it('joins holes with next to nothing between them', () => {
    const near = [laid('a>b', level), laid('c>d', upright), laid('e>f', upright.map(point => ({ ...point, x: 48 })))];
    expect(pathOf(level, cutsOf(near).get('a>b'))).toBe('M0 50L37 50M51 50L100 50');
  });

  it('finds the run under the pointer, and the middle of the longest one', () => {
    const route = [
      { x: 0, y: 0 },
      { x: 0, y: 40 },
      { x: 200, y: 40 },
    ];
    expect(runAt(route, { x: 120, y: 44 }, 8)).toBe(2);
    expect(runAt(route, { x: 3, y: 10 }, 8)).toBe(1);
    expect(runAt(route, { x: 120, y: 80 }, 8)).toBeNull();
    expect(middleOf(route)).toEqual({ x: 100, y: 40 });
  });
});
