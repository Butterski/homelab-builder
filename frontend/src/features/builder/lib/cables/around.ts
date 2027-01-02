import { simplifyRoute } from '../layout/route';
import type { Point, Side } from '../layout/types';
import type { Box, BoxGrid } from './box-grid';

// The way of one cable around the cards, before cables that share a way are
// put side by side (lanes.ts). Every run is horizontal or vertical.

/** An end of a cable: where it leaves a card or a rack, and which way. */
export interface CableEnd extends Point {
  side: Side;
  /** The card or rack it is on. */
  box: string;
  /** Width of the port it sits on. */
  width?: number;
}

/** A cable leaves its port straight for this long. */
export const STUB = 12;
/** No cable comes closer to a card than this. */
export const CLEAR = 7;
/** Where a cable likes to run beside a card. */
export const BESIDE = 16;
/** What a bend costs, as a length of cable. */
const BEND = 60;
/** How far outside the rectangle of its two ends a way is looked for, first and when that fails. */
const REACHES = [160, 2000] as const;
/** Above this many places to look at, a way that is a little longer is taken if it is found sooner. */
const MANY_PLACES = 60_000;

const DIRECTIONS: Record<Side, Point> = {
  top: { x: 0, y: -1 },
  bottom: { x: 0, y: 1 },
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
};
export const isUpright = (side: Side) => side === 'top' || side === 'bottom';

const stubOf = (end: CableEnd): Point => ({
  x: end.x + DIRECTIONS[end.side].x * STUB,
  y: end.y + DIRECTIONS[end.side].y * STUB,
});

/** Whether a straight run passes through a card or too close to it. A cable may touch its own two cards, at the port. */
function isBlocked(p: Point, q: Point, boxes: BoxGrid, own: readonly string[]): boolean {
  const [x1, x2] = p.x < q.x ? [p.x, q.x] : [q.x, p.x];
  const [y1, y2] = p.y < q.y ? [p.y, q.y] : [q.y, p.y];
  return boxes.near(x1 - CLEAR, y1 - CLEAR, x2 + CLEAR, y2 + CLEAR).some(box => {
    const room = own.includes(box.id) ? -1 : CLEAR;
    return x2 > box.x - room && x1 < box.x + box.width + room && y2 > box.y - room && y1 < box.y + box.height + room;
  });
}

/** Two ports that overlap this much are joined by a straight cable instead of one with a tiny step. */
function isStraight(a: CableEnd, b: CableEnd): boolean {
  return Math.abs(a.x - b.x) < ((a.width ?? 0) + (b.width ?? 0)) * 0.375 + 0.6;
}

/**
 * The usual cable: down from a port, along, and down into the card below. It
 * runs along as high as it can. Null when a card is in the way.
 */
function downAndAlong(a: CableEnd, b: CableEnd, boxes: BoxGrid): Point[] | null {
  const [hub, leaf] = a.side === 'bottom' ? [a, b] : [b, a];
  if (hub.side !== 'bottom' || leaf.side !== 'top' || leaf.y - hub.y < 2 * STUB) return null;
  const own = [hub.box, leaf.box];
  const fromA = (points: Point[]) => (hub === a ? points : points.toReversed());
  if (isStraight(hub, leaf)) {
    const x = (hub.x + leaf.x) / 2;
    const [top, bottom] = [
      { x, y: hub.y },
      { x, y: leaf.y },
    ];
    if (!isBlocked(top, bottom, boxes, own)) return fromA([top, bottom]);
  }
  const [highest, lowest] = [hub.y + STUB, leaf.y - STUB];
  const [left, right] = hub.x < leaf.x ? [hub.x, leaf.x] : [leaf.x, hub.x];
  const heights = [highest, lowest];
  for (const box of boxes.near(left - BESIDE, highest, right + BESIDE, lowest)) {
    if (box.x > right + BESIDE || box.x + box.width < left - BESIDE) continue;
    for (const y of [box.y - BESIDE, box.y + box.height + BESIDE]) if (y > highest && y < lowest) heights.push(y);
  }
  for (const y of heights.sort((m, n) => m - n)) {
    const [turn, drop] = [
      { x: hub.x, y },
      { x: leaf.x, y },
    ];
    if (!isBlocked(turn, drop, boxes, []) && !isBlocked(hub, turn, boxes, own) && !isBlocked(drop, leaf, boxes, own)) {
      return fromA([hub, turn, drop, leaf]);
    }
  }
  return null;
}

/** The index of the first value that is not smaller. */
function firstFrom(sorted: readonly number[], value: number): number {
  let low = 0;
  let high = sorted.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (sorted[middle] < value) low = middle + 1;
    else high = middle;
  }
  return low;
}

const distinct = (values: number[]) =>
  values.sort((m, n) => m - n).filter((value, i, all) => i === 0 || value - all[i - 1] > 0.01);

/** A queue that hands out the cheapest entry first. */
class CheapestFirst {
  private readonly heap: Array<{ cost: number; state: number }> = [];

  get size(): number {
    return this.heap.length;
  }

  push(cost: number, state: number): void {
    const { heap } = this;
    heap.push({ cost, state });
    for (let i = heap.length - 1; i > 0; ) {
      const parent = (i - 1) >> 1;
      if (heap[parent].cost <= heap[i].cost) break;
      [heap[parent], heap[i]] = [heap[i], heap[parent]];
      i = parent;
    }
  }

  pop(): number {
    const { heap } = this;
    const first = heap[0];
    const last = heap.pop() as (typeof heap)[number];
    if (heap.length > 0) {
      heap[0] = last;
      for (let i = 0; ; ) {
        const left = 2 * i + 1;
        let least = i;
        if (left < heap.length && heap[left].cost < heap[least].cost) least = left;
        if (left + 1 < heap.length && heap[left + 1].cost < heap[least].cost) least = left + 1;
        if (least === i) break;
        [heap[least], heap[i]] = [heap[i], heap[least]];
        i = least;
      }
    }
    return first.state;
  }
}

/** The shortest way with few bends along the lines beside the cards (A*), within `reach` of the two ends. */
function search(a: CableEnd, b: CableEnd, boxes: BoxGrid, reach: number): Point[] | null {
  const from = stubOf(a);
  const to = stubOf(b);
  const left = Math.min(from.x, to.x) - reach;
  const right = Math.max(from.x, to.x) + reach;
  const top = Math.min(from.y, to.y) - reach;
  const bottom = Math.max(from.y, to.y) + reach;
  const near = boxes
    .near(left, top, right, bottom)
    .filter(box => box.x < right && box.x + box.width > left && box.y < bottom && box.y + box.height > top);
  // Only lines inside the window: beyond it there may be cards nobody asked about.
  const xs = distinct(
    [from.x, to.x, ...near.flatMap(box => [box.x - BESIDE, box.x + box.width + BESIDE])].filter(x => x > left + CLEAR && x < right - CLEAR),
  );
  const ys = distinct(
    [from.y, to.y, ...near.flatMap(box => [box.y - BESIDE, box.y + box.height + BESIDE])].filter(y => y > top + CLEAR && y < bottom - CLEAR),
  );
  const columns = xs.length;
  const size = columns * ys.length;
  // For each place where two lines cross: is the run to the right of it blocked, and the run below it?
  const noRight = new Uint8Array(size);
  const noDown = new Uint8Array(size);
  for (const box of near) {
    const [x1, x2] = [box.x - CLEAR, box.x + box.width + CLEAR];
    const [y1, y2] = [box.y - CLEAR, box.y + box.height + CLEAR];
    for (let row = Math.max(0, firstFrom(ys, y1) - 1); row < ys.length && ys[row] < y2; row++) {
      for (let column = Math.max(0, firstFrom(xs, x1) - 1); column < columns && xs[column] < x2; column++) {
        const cell = row * columns + column;
        if (ys[row] > y1 && column + 1 < columns && xs[column + 1] > x1) noRight[cell] = 1;
        if (xs[column] > x1 && row + 1 < ys.length && ys[row + 1] > y1) noDown[cell] = 1;
      }
    }
  }
  const cellAt = (point: Point) => firstFrom(ys, point.y - 0.005) * columns + firstFrom(xs, point.x - 0.005);
  const pointAt = (cell: number) => ({ x: xs[cell % columns], y: ys[Math.floor(cell / columns)] });
  // A state is a place and the axis the cable came along: 0 sideways, 1 up or down.
  const goal = cellAt(to);
  const goalAxis = isUpright(b.side) ? 1 : 0;
  const start = cellAt(from) * 2 + (isUpright(a.side) ? 1 : 0);
  const costs = new Float64Array(size * 2).fill(Infinity);
  const cameFrom = new Int32Array(size * 2).fill(-1);
  const open = new CheapestFirst();
  costs[start] = 0;
  open.push(0, start);
  // A run stays near the height of the port that feeds it, so the cables of a
  // hub, or of a device in a rack, run together. A device takes its cable on top.
  const hubY = a.side === 'top' ? to.y : from.y;
  const eager = size > MANY_PLACES ? 1.3 : 1;
  while (open.size > 0) {
    const state = open.pop();
    const cell = state >> 1;
    const axis = state & 1;
    if (cell === goal) {
      const points: Point[] = [b, to];
      for (let at = state; at !== -1; at = cameFrom[at]) points.push(pointAt(at >> 1));
      points.push(a);
      return simplifyRoute(points.reverse());
    }
    const here = pointAt(cell);
    const step = (next: number, nextAxis: number) => {
      const there = pointAt(next);
      const length = Math.abs(there.x - here.x) + Math.abs(there.y - here.y);
      const along = nextAxis === 0 ? length * (1 + Math.min(0.2, Math.abs(here.y - hubY) * 0.0002)) : length;
      const bends = (nextAxis === axis ? 0 : 1) + (next === goal && nextAxis !== goalAxis ? 1 : 0);
      const cost = costs[state] + along + bends * BEND;
      const key = next * 2 + nextAxis;
      if (cost >= costs[key] - 1e-9) return;
      costs[key] = cost;
      cameFrom[key] = state;
      open.push(cost + (Math.abs(there.x - to.x) + Math.abs(there.y - to.y)) * eager, key);
    };
    const column = cell % columns;
    const row = (cell - column) / columns;
    if (column + 1 < columns && !noRight[cell]) step(cell + 1, 0);
    if (column > 0 && !noRight[cell - 1]) step(cell - 1, 0);
    if (row + 1 < ys.length && !noDown[cell]) step(cell + columns, 1);
    if (row > 0 && !noDown[cell - columns]) step(cell - columns, 1);
  }
  return null;
}

/** When nothing fits, because a card lies on another: straight through. */
function forceWay(a: CableEnd, b: CableEnd): Point[] {
  const from = stubOf(a);
  const to = stubOf(b);
  const y = (from.y + to.y) / 2;
  return simplifyRoute([a, from, { x: from.x, y }, { x: to.x, y }, to, b]);
}

/** The way of a cable, and how far from its ends a card could change it. */
export interface Way {
  /** The corner points, both ends included. */
  points: Point[];
  reach: number;
}

/** The way from `a` to `b` around the cards. */
export function routeAround(a: CableEnd, b: CableEnd, boxes: BoxGrid): Way {
  const way = (points: Point[], reach: number): Way => ({ points: points.map(({ x, y }) => ({ x, y })), reach });
  const plain = downAndAlong(a, b, boxes);
  if (plain) return way(plain, BESIDE + CLEAR);
  for (const reach of REACHES) {
    const points = search(a, b, boxes, reach);
    if (points) return way(points, reach);
  }
  return way(forceWay(a, b), REACHES[REACHES.length - 1]);
}

/** Whether a card standing at `box` can change what `routeAround` finds between two ends. */
export function dependsOn(a: CableEnd, b: CableEnd, reach: number, box: Box): boolean {
  const room = reach + STUB;
  return (
    box.x < Math.max(a.x, b.x) + room &&
    box.x + box.width > Math.min(a.x, b.x) - room &&
    box.y < Math.max(a.y, b.y) + room &&
    box.y + box.height > Math.min(a.y, b.y) - room
  );
}

/** Whether a cable runs through a card or right beside it. */
export function runsNear(route: readonly Point[], box: Box): boolean {
  const room = BESIDE + 4;
  return route.some((q, i) => {
    if (i === 0) return false;
    const p = route[i - 1];
    return (
      Math.max(p.x, q.x) > box.x - room &&
      Math.min(p.x, q.x) < box.x + box.width + room &&
      Math.max(p.y, q.y) > box.y - room &&
      Math.min(p.y, q.y) < box.y + box.height + room
    );
  });
}
