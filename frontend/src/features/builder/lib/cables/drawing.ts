import type { Point } from '../layout/types';

// A route as an SVG path. Where two cables cross, one of them is cut for a few
// pixels, so it reads as running under the other. The cut is a hole in the
// line, not something painted over it: it looks the same on a zone, in a light
// theme and in an exported picture.

/** Corners are rounded this much. */
const RADIUS = 7;
/** Free space on each side of the cable that lies on top. */
const CUT_MARGIN = 2;
/** A piece of line shorter than this between two cuts is left out. */
const SHORTEST_PIECE = 3;
/** A crossing this close to the end of a run is a corner of the other cable. */
const CORNER = 1;

/** A hole in the run that ends at `points[index]`: its middle along the run, and half its length. */
export interface Cut {
  index: number;
  at: number;
  half: number;
}

const isLevel = (p: Point, q: Point) => Math.abs(p.y - q.y) < 0.01;

/** An SVG path with rounded corners and the given holes. */
export function pathOf(points: readonly Point[], cuts: readonly Cut[] = [], roundness = RADIUS): string {
  if (points.length === 0) return '';
  const radiusAt = (i: number) => {
    if (i <= 0 || i >= points.length - 1) return 0;
    const before = Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
    const after = Math.hypot(points[i + 1].x - points[i].x, points[i + 1].y - points[i].y);
    const radius = Math.min(roundness, before / 2, after / 2);
    return radius < 0.5 ? 0 : radius;
  };
  let path = `M${round(points[0].x)} ${round(points[0].y)}`;
  for (let i = 1; i < points.length; i++) {
    const [p, q] = [points[i - 1], points[i]];
    const length = Math.hypot(q.x - p.x, q.y - p.y);
    if (length === 0) continue;
    const at = (distance: number) =>
      `${round(p.x + ((q.x - p.x) / length) * distance)} ${round(p.y + ((q.y - p.y) / length) * distance)}`;
    const [start, end] = [radiusAt(i - 1), length - radiusAt(i)];
    for (const [from, to] of holesIn(cuts, i, p, q, start, end)) path += `L${at(from)}M${at(to)}`;
    path += `L${at(end)}`;
    const next = points[i + 1];
    const radius = radiusAt(i);
    if (next && radius > 0) {
      const after = Math.hypot(next.x - q.x, next.y - q.y);
      path += `Q${round(q.x)} ${round(q.y)} ${round(q.x + ((next.x - q.x) / after) * radius)} ${round(q.y + ((next.y - q.y) / after) * radius)}`;
    }
  }
  return path;
}

const round = (value: number) => Math.round(value * 100) / 100;

/** The holes of one run as distances from its start, joined where almost nothing is left between two. */
function holesIn(cuts: readonly Cut[], index: number, p: Point, q: Point, start: number, end: number): Array<[number, number]> {
  const own = cuts.filter(cut => cut.index === index);
  if (own.length === 0) return [];
  const level = isLevel(p, q);
  const origin = level ? p.x : p.y;
  const forward = level ? q.x > p.x : q.y > p.y;
  const holes: Array<[number, number]> = [];
  const spans = own
    .map(({ at, half }): [number, number] => {
      const middle = forward ? at - origin : origin - at;
      return [Math.max(start, middle - half), Math.min(end, middle + half)];
    })
    .filter(([from, to]) => to - from > 0.5)
    .sort((a, b) => a[0] - b[0]);
  for (const [from, to] of spans) {
    const last = holes[holes.length - 1];
    if (last && from - last[1] < SHORTEST_PIECE) last[1] = Math.max(last[1], to);
    else holes.push([from, to]);
  }
  return holes;
}

/** A cable as it lies among the others. */
export interface LaidCable {
  key: string;
  points: readonly Point[];
  width: number;
  /** Lies under every cable that is not one of these: a power cable. */
  low: boolean;
  /** The ports it starts and ends at; none for a bundle. */
  ports: readonly string[];
}

/** One cable, or two that start at one port (Wi-Fi clients of one radio): where they meet they branch, they do not cross. */
const joined = (a: LaidCable, b: LaidCable) => a === b || a.ports.some(port => b.ports.includes(port));

/**
 * Where each cable is cut because another lies over it: the level run under
 * the upright one, and a power cable under a network cable either way.
 */
export function cutsOf(cables: readonly LaidCable[]): Map<string, Cut[]> {
  const level: Array<{ cable: LaidCable; index: number; y: number; from: number; to: number }> = [];
  const upright: Array<{ cable: LaidCable; index: number; x: number; from: number; to: number }> = [];
  for (const cable of cables) {
    for (let index = 1; index < cable.points.length; index++) {
      const [p, q] = [cable.points[index - 1], cable.points[index]];
      if (isLevel(p, q)) level.push({ cable, index, y: p.y, from: Math.min(p.x, q.x), to: Math.max(p.x, q.x) });
      else upright.push({ cable, index, x: p.x, from: Math.min(p.y, q.y), to: Math.max(p.y, q.y) });
    }
  }
  level.sort((a, b) => a.y - b.y);
  const heights = Float64Array.from(level, run => run.y);
  const cuts = new Map<string, Cut[]>();
  const cut = (cable: LaidCable, index: number, at: number, over: LaidCable) => {
    const entry = { index, at, half: over.width / 2 + CUT_MARGIN };
    const own = cuts.get(cable.key);
    if (own) own.push(entry);
    else cuts.set(cable.key, [entry]);
  };
  for (const tall of upright) {
    let low = 0;
    let high = heights.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (heights[middle] <= tall.from + CORNER) low = middle + 1;
      else high = middle;
    }
    for (let i = low; i < level.length && heights[i] < tall.to - CORNER; i++) {
      const flat = level[i];
      if (tall.x <= flat.from + CORNER || tall.x >= flat.to - CORNER || joined(flat.cable, tall.cable)) continue;
      if (tall.cable.low && !flat.cable.low) cut(tall.cable, tall.index, flat.y, flat.cable);
      else cut(flat.cable, flat.index, tall.x, tall.cable);
    }
  }
  return cuts;
}

/** The middle of the longest run: where a label or the buttons of a cable go when nothing says better. */
export function middleOf(points: readonly Point[]): Point {
  let best: Point = points[0] ?? { x: 0, y: 0 };
  let longest = -1;
  for (let i = 1; i < points.length; i++) {
    const [p, q] = [points[i - 1], points[i]];
    const length = Math.abs(q.x - p.x) + Math.abs(q.y - p.y);
    if (length > longest) {
      longest = length;
      best = { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 };
    }
  }
  return best;
}

/** The run a point is on: the index of the corner it ends at, or null when none is within `reach`. */
export function runAt(points: readonly Point[], at: Point, reach: number): number | null {
  let best: number | null = null;
  let least = reach;
  for (let i = 1; i < points.length; i++) {
    const [p, q] = [points[i - 1], points[i]];
    const x = Math.min(Math.max(at.x, Math.min(p.x, q.x)), Math.max(p.x, q.x));
    const y = Math.min(Math.max(at.y, Math.min(p.y, q.y)), Math.max(p.y, q.y));
    const away = Math.hypot(at.x - x, at.y - y);
    if (away < least) [best, least] = [i, away];
  }
  return best;
}
