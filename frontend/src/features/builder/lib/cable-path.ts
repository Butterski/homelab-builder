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
 * it or hanging from it while reaching left or right.
 */
type BadgeAlign = 'left' | 'right' | 'above' | 'above-left' | 'above-right' | 'below-left' | 'below-right';

/** A cable as drawn: its path, and where its badge goes. Without `align` the badge is centred on its point, as React Flow puts it. */
export type DrawnPath = { path: string; labelX: number; labelY: number; align?: BadgeAlign };

/** An end of the part of a cable outside racks: a rack's exit or a card's handle. */
type OutsideEnd = { x: number; y: number; position: Position };

/** Room between a badge and the cable runs it must keep clear of. */
const BADGE_GAP = 6;

/**
 * How wide a badge inside a rack may grow (it ends in an ellipsis beyond). The
 * parallel cables of two devices (`RackCable.parallel`) stand their badges in
 * columns this far apart, reaching on away from the rack: a rack of 1U servers
 * each on one switch by an uplink, a second NIC and a BMC needs three badges
 * in every 36 px unit, more than fits one over the other.
 */
export const RACK_BADGE_MAX_PX = 132;
const RACK_BADGE_COLUMN_PX = RACK_BADGE_MAX_PX + BADGE_GAP;

/** One character of the badge's 9 px JetBrains Mono: 600/1000 em. */
const CHAR_PX = 5.4;
/** The gap before each part after the lead (`ml-1`). */
const PART_GAP_PX = 4;
/** An icon in the lead (size-2.5) and its gap (gap-1). */
const ICON_PX = 14;
/** The badge's side padding (px-1.5) and border. */
const FRAME_PX = 2 * 6 + 2;
/** The least of the far device's name worth showing: "· " and two characters before the ellipsis. */
const NAME_MIN_CHARS = 5;

/**
 * Whether a badge inside a rack has room for the far device's name beside the
 * parts that are never cut: the lead (`leadIcon`: drawn after an icon) and the
 * parts after it, each set off by a gap.
 */
export function rackBadgeRoomForName(leadText: string, leadIcon: boolean, tail: readonly string[]): boolean {
  const fixed =
    (leadIcon ? ICON_PX : 0) +
    leadText.length * CHAR_PX +
    tail.reduce((sum, text) => sum + PART_GAP_PX + text.length * CHAR_PX, 0);
  return fixed + PART_GAP_PX + NAME_MIN_CHARS * CHAR_PX <= RACK_BADGE_MAX_PX - FRAME_PX;
}

/** The CSS transform that puts a cable's badge at its point, the way `align` says. */
export function labelTransform(drawn: DrawnPath): string {
  const align = drawn.align ?? '';
  const x = align.endsWith('left') ? '-100%' : align.endsWith('right') ? '0%' : '-50%';
  const y = align.startsWith('above') ? '-100%' : align.startsWith('below') ? '0%' : '-50%';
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
 *   turn in, reaching away from the rack. (The two half-width devices of
 *   one unit never leave by one seam on one side: the half away from that
 *   side goes through a tray.)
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
 * exit, whose ends are `ends`), and where its badge goes:
 * - a cable between two racks: at the rack of the device it feeds (the end on
 *   an ear), where every device has a height of its own, so the cables of one
 *   switch to several devices of another rack do not put their badges on one
 *   spot;
 * - a cable with one end in a rack: where the rack and its other cables leave
 *   it clear (`badgeOfExit`);
 * - a cable that stays in one rack: at its far end (`far`: the end that is
 *   not pointed at or selected), beside the rack at that device's height or
 *   over or under the rack at a strip (`RackEndMark`), so the badges of one
 *   device's cables each stand at their own device and can name it; a cable
 *   parallel to others between the same two devices (`column`: its place
 *   among them) stands in a column of its own, further away from the rack.
 * Without a rack route the cable is `outside` alone.
 */
export function rackCablePath(
  route: RackCableRoute | null,
  outside: DrawnPath | null,
  ends?: { source: OutsideEnd; target: OutsideEnd },
  far: 'source' | 'target' = 'target',
  column = 0,
): DrawnPath {
  if (!route) return outside ?? { path: '', labelX: 0, labelY: 0 };
  if (route.inside) {
    const mark = route.ends[far];
    const away = column * RACK_BADGE_COLUMN_PX;
    return {
      path: roundedPath(route.points, RACK_CORNER, 'M'),
      labelX: mark.x + (mark.reach === 'left' ? -away : away),
      labelY: mark.y,
      align: mark.stand === 'beside' ? mark.reach : `${mark.stand}-${mark.reach}`,
    };
  }
  let path = route.source ? roundedPath(route.source.points, RACK_CORNER, 'M') : '';
  if (outside) path += route.source ? outside.path.replace(/^\s*M/, 'L') : outside.path;
  if (route.target) path += roundedPath(route.target.points.toReversed(), RACK_CORNER, 'L');
  // The end that is a card's handle, when only one end is in a rack.
  const card = !ends ? null : route.source && !route.target ? ends.target : !route.source ? ends.source : null;
  const { source, target } = route;
  const leg = source && target ? (target.input || !source.input ? target : source) : (source ?? target);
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
