import type { Point, Side } from './types';

/**
 * How a step-style cable runs between two handles.
 *
 * The canvas draws cables with React Flow's `getSmoothStepPath`. This file
 * reproduces the corner points of that path for every pair of handle sides: a
 * card has its handles on the top and bottom edges, and a cable leaves or
 * enters a rack on its left or right edge (lib/rack/cables.ts). There is one
 * deliberate difference from React Flow's default: from a bottom port to a top
 * handle, the sideways run sits just under the port instead of halfway between
 * the two cards. `custom-edge.tsx` passes the same value to React Flow, and
 * `route.test.ts` compares this file with the installed path function, so the
 * layout engine and the canvas cannot drift apart unnoticed.
 */

/** React Flow keeps a cable straight for this long after a handle before it may turn. */
export const HANDLE_GAP = 20;

/** How far under its port a cable runs sideways. */
export const CABLE_BUS_OFFSET = 30;

/** A cable leaves a port and enters a top handle cleanly only if they are further apart than this. */
const MIN_CLEAN_DROP = 2 * HANDLE_GAP;

/**
 * The y of the sideways run for a cable between a bottom port and a top handle,
 * or undefined when React Flow should decide (same-side handles, ends too close).
 * Pass the result as `centerY` to `getSmoothStepPath`.
 */
export function stepBusY(
  sourceY: number,
  sourceSide: Side,
  targetY: number,
  targetSide: Side,
): number | undefined {
  if (sourceSide === 'bottom' && targetSide === 'top' && targetY - sourceY > MIN_CLEAN_DROP) {
    return Math.min(sourceY + CABLE_BUS_OFFSET, targetY - HANDLE_GAP);
  }
  if (sourceSide === 'top' && targetSide === 'bottom' && sourceY - targetY > MIN_CLEAN_DROP) {
    // The port is at the target end here: the cable was drawn from the device up to the hub.
    return Math.min(targetY + CABLE_BUS_OFFSET, sourceY - HANDLE_GAP);
  }
  return undefined;
}

const DIRECTIONS: Record<Side, Point> = {
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
  top: { x: 0, y: -1 },
  bottom: { x: 0, y: 1 },
};

/**
 * The corner points of a cable from `source` to `target`, both ends included,
 * for any pair of handle sides: React Flow's `getPoints` (the step path of
 * `@xyflow/system`) with the run under the port of `stepBusY`. Consecutive
 * points are joined by straight horizontal or vertical runs.
 */
export function cableRoute(source: Point, sourceSide: Side, target: Point, targetSide: Side): Point[] {
  const sourceDir = DIRECTIONS[sourceSide];
  const targetDir = DIRECTIONS[targetSide];
  const sourceGapped = { x: source.x + sourceDir.x * HANDLE_GAP, y: source.y + sourceDir.y * HANDLE_GAP };
  const targetGapped = { x: target.x + targetDir.x * HANDLE_GAP, y: target.y + targetDir.y * HANDLE_GAP };
  const horizontal = sourceSide === 'left' || sourceSide === 'right';
  const axis = horizontal ? 'x' : 'y';
  const across = horizontal ? 'y' : 'x';
  // Which way the cable heads along the source handle's axis.
  const heading = sourceGapped[axis] < targetGapped[axis] ? 1 : -1;

  let points: Point[];
  const sourceShift = { x: 0, y: 0 };
  const targetShift = { x: 0, y: 0 };
  if (sourceDir[axis] * targetDir[axis] === -1) {
    // Facing handles: along, across in the middle (or on the bus), along.
    // The same arithmetic as React Flow, so the points are equal to the last bit.
    const centerX = horizontal
      ? sourceGapped.x + (targetGapped.x - sourceGapped.x) * 0.5
      : (sourceGapped.x + targetGapped.x) / 2;
    const centerY =
      stepBusY(source.y, sourceSide, target.y, targetSide) ??
      (horizontal
        ? (sourceGapped.y + targetGapped.y) / 2
        : sourceGapped.y + (targetGapped.y - sourceGapped.y) * 0.5);
    const verticalSplit = [
      { x: centerX, y: sourceGapped.y },
      { x: centerX, y: targetGapped.y },
    ];
    const horizontalSplit = [
      { x: sourceGapped.x, y: centerY },
      { x: targetGapped.x, y: centerY },
    ];
    points =
      sourceDir[axis] === heading
        ? horizontal
          ? verticalSplit
          : horizontalSplit
        : horizontal
          ? horizontalSplit
          : verticalSplit;
  } else {
    // One corner: x from one end and y from the other.
    const sourceTarget = [{ x: sourceGapped.x, y: targetGapped.y }];
    const targetSource = [{ x: targetGapped.x, y: sourceGapped.y }];
    points = horizontal
      ? sourceDir.x === heading
        ? targetSource
        : sourceTarget
      : sourceDir.y === heading
        ? sourceTarget
        : targetSource;
    if (sourceSide === targetSide) {
      const apart = Math.abs(source[axis] - target[axis]);
      if (apart <= HANDLE_GAP) {
        const shift = Math.min(HANDLE_GAP - 1, HANDLE_GAP - apart);
        if (sourceDir[axis] === heading) sourceShift[axis] = (sourceGapped[axis] > source[axis] ? -1 : 1) * shift;
        else targetShift[axis] = (targetGapped[axis] > target[axis] ? -1 : 1) * shift;
      }
    } else {
      const sameDir = sourceDir[axis] === targetDir[across];
      const sourceBeyond = sourceGapped[across] > targetGapped[across];
      const sourceShort = sourceGapped[across] < targetGapped[across];
      const flip =
        sourceDir[axis] === 1
          ? (!sameDir && sourceBeyond) || (sameDir && sourceShort)
          : (!sameDir && sourceShort) || (sameDir && sourceBeyond);
      if (flip) points = horizontal ? sourceTarget : targetSource;
    }
  }

  return [
    source,
    { x: sourceGapped.x + sourceShift.x, y: sourceGapped.y + sourceShift.y },
    ...points,
    { x: targetGapped.x + targetShift.x, y: targetGapped.y + targetShift.y },
    target,
  ];
}

/** True when React Flow routes this cable around instead of straight down: the ends are too close or reversed. */
export function isWrapped(source: Point, sourceSide: Side, target: Point, targetSide: Side): boolean {
  if (sourceSide === targetSide) return true;
  const vertical = (side: Side) => side === 'top' || side === 'bottom';
  if (vertical(sourceSide) && vertical(targetSide)) {
    return stepBusY(source.y, sourceSide, target.y, targetSide) === undefined;
  }
  // A cable to or from the side of a rack is clean when no run of it goes back
  // against the way it leaves its source or the way it enters its target.
  const out = DIRECTIONS[sourceSide];
  const into = DIRECTIONS[targetSide];
  const route = simplifyRoute(cableRoute(source, sourceSide, target, targetSide));
  for (let i = 1; i < route.length; i++) {
    const dx = route[i].x - route[i - 1].x;
    const dy = route[i].y - route[i - 1].y;
    if (dx * out.x + dy * out.y < 0 || dx * into.x + dy * into.y > 0) return true;
  }
  return false;
}

/** Coordinates closer than this are the same place; the difference is rounding. */
const SAME_PLACE = 1e-6;

/** A route without repeated points and without points in the middle of a straight run. */
export function simplifyRoute(points: Point[]): Point[] {
  const result: Point[] = [];
  for (const raw of points) {
    const last = result[result.length - 1];
    // A port placed exactly over a handle can be off by rounding, which would
    // turn one straight drop into two runs with an invisible step between them.
    const point = last
      ? {
          x: Math.abs(raw.x - last.x) < SAME_PLACE ? last.x : raw.x,
          y: Math.abs(raw.y - last.y) < SAME_PLACE ? last.y : raw.y,
        }
      : raw;
    if (last && last.x === point.x && last.y === point.y) continue;
    const before = result[result.length - 2];
    if (
      before &&
      last &&
      ((before.x === last.x && last.x === point.x) || (before.y === last.y && last.y === point.y))
    ) {
      result[result.length - 1] = point;
      continue;
    }
    result.push(point);
  }
  return result;
}
