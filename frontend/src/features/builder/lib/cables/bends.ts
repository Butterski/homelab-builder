import { simplifyRoute } from '../layout/route';
import type { Point } from '../layout/types';
import { isUpright, type CableEnd } from './around';
import { STUB } from './distances';

// A cable the user bent by hand. Its corners are stored with the cable,
// relative to the port it leaves, so a bend moves along with that device and
// with a group of devices; the far end follows wherever the other device goes.

/** More corners than this nobody draws by hand; the server refuses them (maxCableBends in build_service.go). */
export const MAX_BENDS = 16;

/** Stored corners where they are on the canvas. */
export const cornersOf = (source: Point, bends: readonly Point[]): Point[] =>
  bends.map(bend => ({ x: source.x + bend.x, y: source.y + bend.y }));

/** Corners on the canvas as they are stored. */
export const bendsOf = (source: Point, corners: readonly Point[]): Point[] =>
  corners.map(corner => ({ x: Math.round(corner.x - source.x), y: Math.round(corner.y - source.y) }));

/**
 * The route through corners set by hand, joined to where the two ports are
 * now. Null when they no longer fit the ends, for example after a device moved
 * into a rack and its cable leaves on another side.
 */
export function bentRoute(a: CableEnd, b: CableEnd, corners: readonly Point[]): Point[] | null {
  if (corners.length === 0) return null;
  const inner = corners.map(corner => ({ ...corner }));
  const first = inner[0];
  const last = inner[inner.length - 1];
  if (isUpright(a.side)) first.x = a.x;
  else first.y = a.y;
  if (isUpright(b.side)) last.x = b.x;
  else last.y = b.y;
  const route = [{ x: a.x, y: a.y }, ...inner, { x: b.x, y: b.y }];
  const isSquare = route.every(
    (point, i) => i === 0 || Math.abs(point.x - route[i - 1].x) < 1.5 || Math.abs(point.y - route[i - 1].y) < 1.5,
  );
  return isSquare ? simplifyRoute(squared(route)) : null;
}

/** Takes out the rounding of stored corners: every run exactly level or upright. */
function squared(route: Point[]): Point[] {
  for (let i = 1; i < route.length - 1; i++) {
    const [before, here] = [route[i - 1], route[i]];
    if (Math.abs(here.x - before.x) <= Math.abs(here.y - before.y)) here.x = before.x;
    else here.y = before.y;
  }
  return route;
}

/**
 * The corners of a route after the run that ends at `index` was pulled
 * sideways by `by`. A run that starts or ends at a port keeps a short piece
 * there and steps out to where it was pulled.
 */
export function withRunMoved(points: readonly Point[], index: number, by: number): Point[] {
  const [p, q] = [points[index - 1], points[index]];
  const level = Math.abs(p.y - q.y) < 0.01;
  const shifted = (point: Point): Point => (level ? { x: point.x, y: point.y + by } : { x: point.x + by, y: point.y });
  const length = level ? q.x - p.x : q.y - p.y;
  const stub = Math.sign(length) * Math.min(STUB, Math.abs(length) / 3);
  const towards = (point: Point, step: number): Point => (level ? { x: point.x + step, y: point.y } : { x: point.x, y: point.y + step });
  const corners: Point[] = points.slice(1, index - 1).map(point => ({ ...point }));
  if (index === 1) {
    const out = towards(p, stub);
    corners.push(out, shifted(out));
  } else {
    corners.push(shifted(p));
  }
  if (index === points.length - 1) {
    const back = towards(q, -stub);
    corners.push(shifted(back), back);
  } else {
    corners.push(shifted(q));
  }
  corners.push(...points.slice(index + 1, -1).map(point => ({ ...point })));
  return corners;
}
