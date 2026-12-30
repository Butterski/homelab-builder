import { Position } from '@xyflow/react';
import { HANDLE_GAP, simplifyRoute, stepBusY } from './layout/route';
import type { Point, Side } from './layout/types';
import { POWER_IN_PREFIX, powerHandleIndex } from './power-ports';
import { mountedEndOf, rackCableRoute, type Leg, type RackCable, type RackCableRoute } from './rack/cables';

const SIDES: Record<Position, Side> = {
  [Position.Top]: 'top',
  [Position.Bottom]: 'bottom',
  [Position.Left]: 'left',
  [Position.Right]: 'right',
};

/**
 * `centerY` for React Flow's step path between two handles: the sideways run
 * sits just under the port. Undefined lets React Flow decide, which is the case
 * for cables attached to the side of a card (the "floating" connection style)
 * or of a rack, and for ends that are too close to route cleanly.
 */
export function stepCableBusY(
  sourceY: number,
  sourcePosition: Position,
  targetY: number,
  targetPosition: Position,
): number | undefined {
  return stepBusY(sourceY, SIDES[sourcePosition], targetY, SIDES[targetPosition]);
}

// ─── Cables to devices in a rack ────────────────────────────────────────────

/**
 * The route of a cable with an end on a device in a rack (lib/rack/cables.ts),
 * from what the canvas handed the cable about its racks once per graph
 * (`RACK_CABLE_KEY` in its data), where its two devices stand, and React
 * Flow's handle coordinates. Null for a cable between two cards outside racks.
 */
export function rackRouteOf(
  racked: RackCable | undefined,
  cable: {
    sourceHandle?: string | null;
    targetHandle?: string | null;
    sourceX: number;
    sourceY: number;
    targetX: number;
    targetY: number;
    /** Where each device stands on the canvas (React Flow's `positionAbsolute`). */
    sourceAt?: Point;
    targetAt?: Point;
  },
): RackCableRoute | null {
  const from = { x: cable.sourceX, y: cable.sourceY };
  const to = { x: cable.targetX, y: cable.targetY };
  const source =
    racked?.source && cable.sourceAt
      ? mountedEndOf(racked.source, cable.sourceAt, cable.sourceHandle || 'eth0', from)
      : null;
  const target =
    racked?.target && cable.targetAt
      ? mountedEndOf(racked.target, cable.targetAt, cable.targetHandle || 'target-0', to)
      : null;
  if (!source && !target) return null;
  return rackCableRoute(source ?? { point: from }, target ?? { point: to });
}

/** Corners of a route inside a rack: lanes are 3 px apart, so the bends stay small. */
const RACK_CORNER = 4;

/** A route as an SVG path with rounded corners, the way React Flow bends a step path. */
function roundedPath(raw: Point[], radius: number, command: 'M' | 'L'): string {
  const points = simplifyRoute(raw);
  let path = `${command}${points[0].x} ${points[0].y}`;
  for (let i = 1; i < points.length - 1; i++) {
    const [a, b, c] = [points[i - 1], points[i], points[i + 1]];
    const size = Math.min(Math.hypot(b.x - a.x, b.y - a.y) / 2, Math.hypot(c.x - b.x, c.y - b.y) / 2, radius);
    if (a.y === b.y) {
      const xDir = a.x < c.x ? -1 : 1;
      const yDir = a.y < c.y ? 1 : -1;
      path += `L${b.x + size * xDir} ${b.y}Q${b.x} ${b.y} ${b.x} ${b.y + size * yDir}`;
    } else {
      const xDir = a.x < c.x ? 1 : -1;
      const yDir = a.y < c.y ? -1 : 1;
      path += `L${b.x} ${b.y + size * yDir}Q${b.x} ${b.y} ${b.x + size * xDir} ${b.y}`;
    }
  }
  const last = points[points.length - 1];
  if (points.length > 1) path += `L${last.x} ${last.y}`;
  return path;
}

/** The point halfway along a route. */
function middleOf(points: Point[]): Point {
  let total = 0;
  for (let i = 1; i < points.length; i++) total += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
  let left = total / 2;
  for (let i = 1; i < points.length; i++) {
    const length = Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
    if (length >= left && length > 0) {
      const t = left / length;
      return { x: points[i - 1].x + (points[i].x - points[i - 1].x) * t, y: points[i - 1].y + (points[i].y - points[i - 1].y) * t };
    }
    left -= length;
  }
  return points[0];
}

/** Where the part outside the racks starts and ends: an exit of a rack, or the handle of a card. */
export function outsideEnds(
  route: Extract<RackCableRoute, { inside: false }>,
  source: { x: number; y: number; position: Position },
  target: { x: number; y: number; position: Position },
) {
  const end = (leg: Leg | null, plain: typeof source) =>
    leg ? { x: leg.exit.x, y: leg.exit.y, position: leg.side === 'left' ? Position.Left : Position.Right } : plain;
  return { source: end(route.source, source), target: end(route.target, target) };
}

/**
 * How a badge sits at its point: reaching left or right from it (beside a
 * rack, away from it), standing on it (over a card's uplink), or standing on
 * it while reaching left or right.
 */
type BadgeAlign = 'left' | 'right' | 'above' | 'above-left' | 'above-right';

/** A cable as drawn: its path, and where its badge goes. Without `align` the badge is centred on its point, as React Flow puts it. */
export type DrawnPath = { path: string; labelX: number; labelY: number; align?: BadgeAlign };

/** An end of the part of a cable outside racks: a rack's exit or a card's handle. */
type OutsideEnd = { x: number; y: number; position: Position };

/** Room between a badge and the cable runs it must keep clear of. */
const BADGE_GAP = 6;

/** The CSS transform that puts a cable's badge at its point, the way `align` says. */
export function labelTransform(drawn: DrawnPath): string {
  const align = drawn.align ?? '';
  const x = align.endsWith('left') ? '-100%' : align.endsWith('right') ? '0%' : '-50%';
  const y = align.startsWith('above') ? '-100%' : '-50%';
  return `translate(${x}, ${y}) translate(${drawn.labelX}px,${drawn.labelY}px)`;
}

/**
 * Where the badge of a cable that leaves a rack goes, so that no other cable of
 * the rack runs through it. Beside the rack every cable leaving one side runs
 * 20 px out before it turns, and many turn in that same column, while the
 * cables of one device share their way out. So:
 * - to a card's uplink: the badge stands over the uplink, on the cable's own
 *   last drop, where only that cable runs;
 * - otherwise: just above the cable's way out, beyond the column the cables
 *   turn in, reaching away from the rack.
 */
function badgeOfExit(leg: Leg, card: OutsideEnd | null): Pick<DrawnPath, 'labelX' | 'labelY' | 'align'> {
  if (card?.position === Position.Top) {
    return { labelX: card.x, labelY: card.y - HANDLE_GAP - BADGE_GAP, align: 'above' };
  }
  const outward = HANDLE_GAP + BADGE_GAP;
  return {
    labelX: leg.exit.x + (leg.side === 'left' ? -outward : outward),
    labelY: leg.exit.y - BADGE_GAP / 2,
    align: leg.side === 'left' ? 'above-left' : 'above-right',
  };
}

/**
 * The whole cable as one SVG path: inside a rack with rounded corners, the
 * part outside racks as the cable's own style drew it (`outside`, from exit to
 * exit, whose ends are `ends`). Its badge sits where the rack and its other
 * cables leave it clear (`badgeOfExit`), or for a cable that stays in one rack
 * beside the rack's nearer edge at the height of the cable's middle. Without a
 * rack route the cable is `outside` alone.
 */
export function rackCablePath(
  route: RackCableRoute | null,
  outside: DrawnPath | null,
  ends?: { source: OutsideEnd; target: OutsideEnd },
): DrawnPath {
  if (!route) return outside ?? { path: '', labelX: 0, labelY: 0 };
  if (route.inside) {
    const middle = middleOf(route.points);
    const { box } = route;
    const left = middle.x < box.x + box.width / 2;
    return {
      path: roundedPath(route.points, RACK_CORNER, 'M'),
      labelX: left ? box.x - BADGE_GAP : box.x + box.width + BADGE_GAP,
      labelY: middle.y,
      align: left ? 'left' : 'right',
    };
  }
  let path = route.source ? roundedPath(route.source.points, RACK_CORNER, 'M') : '';
  if (outside) path += route.source ? outside.path.replace(/^\s*M/, 'L') : outside.path;
  if (route.target) path += roundedPath(route.target.points.toReversed(), RACK_CORNER, 'L');
  // The end that is a card's handle, when only one end is in a rack.
  const card = !ends ? null : route.source && !route.target ? ends.target : !route.source ? ends.source : null;
  const leg = route.source ?? route.target;
  return { path, ...(leg ? badgeOfExit(leg, card) : { labelX: outside?.labelX ?? 0, labelY: outside?.labelY ?? 0 }) };
}

/**
 * What a cable shows beyond its route, by where it runs and what is pointed
 * at. A rack holds dozens of cables, so one that stays inside it shows its
 * badge only while the cable or one of its devices is pointed at or selected
 * (`badge`: null leaves the badge to the usual rules), and a power cable there
 * is faint until it or one of its devices is selected. A device's second and
 * further power feeds (`pwr-in-1` and up) are dashed, so feed A and feed B
 * tell apart wherever they run.
 */
export function rackCableLook(cable: {
  inRack: boolean;
  power: boolean;
  /** The cable or one of its devices is selected. */
  highlighted: boolean;
  /** The pointer is on one of its devices. */
  pointedAt: boolean;
  sourceHandle?: string | null;
  targetHandle?: string | null;
}): { badge: boolean | null; muted: boolean; dashed: boolean } {
  return {
    badge: cable.inRack ? cable.highlighted || cable.pointedAt : null,
    muted: cable.power && cable.inRack && !cable.highlighted,
    dashed:
      cable.power &&
      (powerHandleIndex(cable.sourceHandle, POWER_IN_PREFIX) >= 1 ||
        powerHandleIndex(cable.targetHandle, POWER_IN_PREFIX) >= 1),
  };
}
