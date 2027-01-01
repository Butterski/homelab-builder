import type { Edge } from '@xyflow/react';
import type { HardwareType } from '../../../../types';
import { isSecondaryHandle } from '../interface-handles';
import { cableRoute } from '../layout/route';
import { POWER_IN_PREFIX } from '../power-ports';
import {
  elevationWidth,
  faceLeft,
  isRackable,
  mountRect,
  PANEL_INSET_PX,
  RACK_BODY_TOP,
  RACK_DUCT_PX,
  RACK_FOOTER_PX,
  RACK_UNIT_PX,
  rackBox,
  rackSpecOf,
  STRIP_WIDTH_PX,
  unitTop,
  type HandleSide,
  type Mount,
  type RackFace,
  type RackSide,
  type RackSpec,
  type Rect,
} from './geometry';
import { facesOf, placeUnplaced, rackContents } from './occupancy';

// How a cable runs inside a rack. The canvas draws it (custom-edge.tsx through
// lib/cable-path.ts) and the layout engine places cards by it (lib/layout), so
// both read this one file.
//
// A cable never crosses a panel, nor a unit number on a rail. It runs only
// where a real rack has room:
// - in the seam under a panel (a cable leaves an output on the bottom edge
//   straight down into it; from an ear it first runs down the gap between the
//   panel and the rail), so it crosses a rail between two unit numbers;
// - in the side channels, in one of four lanes spread over the part a
//   vertical strip leaves free, between it and the rail; the lane is the slot
//   of the device modulo 4, so the cables of one device run as one bundle;
// - in the tray under the header and in the plinth under the last unit, where
//   cables cross from one channel to another.
//
// With both faces drawn, the outer channels are the front's left one and the
// rear's right one; the two in the middle are inner channels.
//
// Inside one rack a cable goes from lane to lane: one vertical run when both
// ends use the same channel, else down or up to the nearer tray, along it and
// back. A cable that leaves the rack does so on the side facing its other end
// (left of the rack's middle or not), at an exit on that outer edge: sideways
// at the height it reached its lane when its channel is the outer channel on
// that side, else through the nearer tray. From there to the other end it is
// an ordinary cable (React Flow's step path between the two sides, which the
// layout engine reproduces in layout/route.ts), so it never runs back across
// the rack.

export interface Point {
  x: number;
  y: number;
}

/** A side channel of one face. */
export interface Channel {
  face: RackFace;
  side: RackSide;
}

/** The rows a vertical strip stands in. */
export interface StripRows {
  face: RackFace;
  side: RackSide;
  slot: number;
  units: number;
}

/** A rack where it stands, in canvas coordinates (or any coordinates the caller uses throughout). */
export interface RackPlace {
  x: number;
  y: number;
  spec: Pick<RackSpec, 'size' | 'width'>;
  faces: readonly RackFace[];
  /** The vertical strips in its channels: a cable leaves the rack between them. */
  strips: readonly StripRows[];
}

export type PlacedMount = Mount & { slot: number };

/** One end of a cable on a mounted device. */
export interface MountedEnd {
  /** Two ends in the same rack (same id) are joined inside it. */
  rackId: string;
  rack: RackPlace;
  mount: PlacedMount;
  /**
   * The handle: the edge of the panel it is on, and where it is. Only the
   * coordinate along that edge is read; the other one is the edge itself.
   */
  handle: { side: HandleSide; x: number; y: number };
}

/** One end of a cable on a card that is not in a rack: where its handle is. */
export interface FreeEnd {
  point: Point;
}

export type CableEnd = MountedEnd | FreeEnd;

/** From a mounted end's handle to where the cable leaves the rack, both included. */
export interface Leg {
  points: Point[];
  exit: Point;
  side: RackSide;
  /** Straight out of the outer channel on its side, not through a tray. */
  direct: boolean;
  /** The end is an input (an ear, a strip's power inlet): the device the cable feeds. */
  input: boolean;
}

/**
 * Where the badge of a cable that stays in one rack stands when it names the
 * device at one end: the point, the side it reaches to (away from the rack),
 * and whether it is centred on the point, stands on it or hangs from it. See
 * `endMark` for the rule.
 */
export interface RackEndMark {
  x: number;
  y: number;
  reach: RackSide;
  stand: 'beside' | 'above' | 'below';
}

export type RackCableRoute =
  /** Both ends in one rack: the whole route, where the rack stands and where the two handles are. */
  | { inside: true; points: Point[]; box: Rect; ends: { source: RackEndMark; target: RackEndMark } }
  /** The legs of the mounted ends (null for an end outside racks); the part between them is an ordinary cable. */
  | { inside: false; source: Leg | null; target: Leg | null };

export const isMounted = (end: CableEnd): end is MountedEnd => 'rack' in end;

// ─── Where cables run ───────────────────────────────────────────────────────

/** Lanes in a side channel. */
export const CABLE_LANES = 4;
/** Where the part of a channel a strip leaves free starts, from the channel's outer edge. */
const FREE_FROM_PX = 1 + STRIP_WIDTH_PX;
/** The lanes are spread evenly over the free part, clear of the strip and of the rail. */
export const LANE_PITCH_PX = (RACK_DUCT_PX - FREE_FROM_PX) / (CABLE_LANES + 1);

/**
 * Where cables run in the tray under the header: in its lower part, under the
 * face names written at its top.
 */
export const TRAY_Y = RACK_BODY_TOP - 4;

/** The middle of the plinth under the last unit. */
export const plinthY = (size: number) => RACK_BODY_TOP + size * RACK_UNIT_PX + RACK_FOOTER_PX / 2;

/** The lane a device's cables use: its slot modulo the number of lanes. */
export const laneOf = (slot: number) => ((slot % CABLE_LANES) + CABLE_LANES) % CABLE_LANES;

/** The x of a lane, relative to the rack. */
export function laneX(spec: Pick<RackSpec, 'width'>, faces: readonly RackFace[], channel: Channel, lane: number): number {
  const left = faceLeft(spec, faces, channel.face);
  const offset = FREE_FROM_PX + LANE_PITCH_PX * (lane + 1);
  return channel.side === 'left' ? left + offset : left + elevationWidth(spec.width) - offset;
}

/** Whether a channel is at the outer edge of the rack. */
export function isOuterChannel(faces: readonly RackFace[], channel: Channel): boolean {
  if (faces.length < 2) return true;
  return channel.face === 'front' ? channel.side === 'left' : channel.side === 'right';
}

/** The channel of a face next to the other face. Only asked with both faces drawn. */
const innerSide = (face: RackFace): RackSide => (face === 'front' ? 'right' : 'left');

/**
 * Which edge of a mounted device a handle is on, as `panelHandles` puts it,
 * from the handle's id alone: the uplink, extra NICs and BMC on the left ear,
 * power inlets on the right one (both on the outer ear of a half-width
 * device), every output on the bottom edge; on a vertical strip power in at
 * the top and the sockets on the side facing the equipment.
 */
export function panelHandleSide(handle: string, mount: Pick<Mount, 'half' | 'side'>): HandleSide {
  const powerIn = handle.startsWith(POWER_IN_PREFIX);
  if (mount.side) return powerIn ? 'top' : mount.side === 'left' ? 'right' : 'left';
  if (powerIn) return mount.half ?? 'right';
  if (handle === 'target-0' || isSecondaryHandle(handle)) return mount.half ?? 'left';
  return 'bottom';
}

/** The channel an end enters on its own; null for an output of a full-width panel, which goes where the other end is. */
function ownChannel(end: MountedEnd): Channel | null {
  const { mount, handle } = end;
  if (mount.side) return { face: mount.face, side: mount.side };
  if (handle.side === 'left' || handle.side === 'right') return { face: mount.face, side: handle.side };
  if (mount.half) return { face: mount.face, side: mount.half };
  return null;
}

/** The panel of an end, relative to its rack. */
function panelOf(end: MountedEnd): Rect {
  return mountRect(end.rack.spec, end.rack.faces, end.mount) as Rect;
}

/**
 * From the handle into a lane of `channel`, relative to the rack: down into the
 * seam and sideways for an output on the bottom edge; from an ear down beside
 * the panel to the same seam and sideways, so no cable crosses a unit number
 * on the rail; sideways from a strip's socket; up out of a strip's top and
 * sideways.
 */
function toLane(end: MountedEnd, channel: Channel, lane: number): Point[] {
  const { rack, handle } = end;
  const panel = panelOf(end);
  const x = handle.x - rack.x;
  const y = handle.y - rack.y;
  const lx = laneX(rack.spec, rack.faces, channel, lane);
  const seam = panel.y + panel.height + PANEL_INSET_PX;
  switch (handle.side) {
    case 'left':
    case 'right': {
      const edge = handle.side === 'left' ? panel.x : panel.x + panel.width;
      // A strip's socket faces the equipment from inside the channel: straight into the lane.
      if (end.mount.side) return [{ x: edge, y }, { x: lx, y }];
      // An ear: down the gap between the panel and the rail to the seam under
      // the panel, so the cable crosses the rail between two unit numbers.
      const beside = handle.side === 'left' ? edge - PANEL_INSET_PX / 2 : edge + PANEL_INSET_PX / 2;
      return [{ x: edge, y }, { x: beside, y }, { x: beside, y: seam }, { x: lx, y: seam }];
    }
    case 'top': {
      const gap = panel.y - PANEL_INSET_PX;
      return [{ x, y: panel.y }, { x, y: gap }, { x: lx, y: gap }];
    }
    default:
      return [{ x, y: panel.y + panel.height }, { x, y: seam }, { x: lx, y: seam }];
  }
}

/** The tray or the plinth, whichever is nearer to `y`. */
function nearerTray(size: number, y: number): number {
  const plinth = plinthY(size);
  return y < (TRAY_Y + plinth) / 2 ? TRAY_Y : plinth;
}

/**
 * The height at which a cable can cross the outer part of a channel near `y`:
 * `y` itself unless a strip stands there, else the gap above or below that
 * strip, whichever is nearer (the one below for a strip's own sockets).
 */
function crossingHeight(end: MountedEnd, channel: Channel, y: number): number {
  const { rack, mount } = end;
  const own: StripRows | null = mount.side ? { face: mount.face, side: mount.side, slot: mount.slot, units: mount.units } : null;
  const strips = own ? [own, ...rack.strips] : rack.strips;
  for (const strip of strips) {
    if (strip.face !== channel.face || strip.side !== channel.side) continue;
    const above = unitTop(strip.slot);
    const below = unitTop(strip.slot + strip.units);
    if (y <= above + PANEL_INSET_PX || y >= below - PANEL_INSET_PX) continue;
    if (strip === own) return below;
    return y - above <= below - y ? above : below;
  }
  return y;
}

const offset = (points: Point[], by: Point): Point[] => points.map(point => ({ x: point.x + by.x, y: point.y + by.y }));

/**
 * How a mounted end leaves its rack on the side `toward` (the one facing the
 * other end): into its lane, then sideways when that lane is in the outer
 * channel on that side, else through the nearer tray to that edge.
 */
export function exitLeg(end: MountedEnd, toward: RackSide): Leg {
  const { rack } = end;
  const channel = ownChannel(end) ?? { face: end.mount.face, side: toward };
  const points = toLane(end, channel, laneOf(end.mount.slot));
  const last = points[points.length - 1];
  const x = toward === 'left' ? 0 : rackBox(rack.spec, rack.faces).width;
  const direct = channel.side === toward && isOuterChannel(rack.faces, channel);
  const y = direct ? crossingHeight(end, channel, last.y) : nearerTray(rack.spec.size, last.y);
  if (y !== last.y) points.push({ x: last.x, y });
  points.push({ x, y });
  const origin = { x: rack.x, y: rack.y };
  const { handle, mount } = end;
  const input = handle.side === 'top' || (!mount.side && (handle.side === 'left' || handle.side === 'right'));
  return {
    points: offset(points, origin),
    exit: { x: x + origin.x, y: y + origin.y },
    side: toward,
    direct,
    input,
  };
}

/** The side of a rack a point is on: left of its middle or not. */
export function sideTowards(rack: RackPlace, point: Point): RackSide {
  return point.x < rack.x + rackBox(rack.spec, rack.faces).width / 2 ? 'left' : 'right';
}

/** A cable between two devices of one rack, relative to it. */
function insideRoute(source: MountedEnd, target: MountedEnd): Point[] {
  const sameFace = source.mount.face === target.mount.face;
  // An output of a full-width panel goes to the channel the other end uses on
  // its face, else to its face's channel next to the other face. Two such
  // outputs on one face meet in the left channel.
  const choose = (face: RackFace, other: Channel | null): Channel =>
    other && other.face === face
      ? other
      : { face, side: !other && sameFace ? 'left' : innerSide(face) };
  const from = ownChannel(source) ?? choose(source.mount.face, ownChannel(target));
  const to = ownChannel(target) ?? choose(target.mount.face, from);
  const lane = laneOf(source.mount.slot);
  const start = toLane(source, from, lane);
  if (from.face === to.face && from.side === to.side) {
    // One vertical run in the source's lane.
    return [...start, ...toLane(target, to, lane).toReversed()];
  }
  const end = toLane(target, to, laneOf(target.mount.slot)).toReversed();
  const a = start[start.length - 1];
  const b = end[0];
  const tray = nearerTray(source.rack.spec.size, (a.y + b.y) / 2);
  return [...start, { x: a.x, y: tray }, { x: b.x, y: tray }, ...end];
}

/** Where a cable runs from both exits of an end in a rack, and where that rack stands sideways. */
export interface ExitChoice {
  /** The rack's left edge and width. */
  x: number;
  width: number;
  left: Leg;
  right: Leg;
}

const lengthOf = (points: Point[]) => {
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    total += Math.abs(points[i].x - points[i - 1].x) + Math.abs(points[i].y - points[i - 1].y);
  }
  return total;
};

/**
 * The side both ends of a cable between two racks leave on when the racks
 * stand over each other (they overlap sideways): facing sides would send the
 * cable back across a rack. Of the two sides, the one with the shorter route
 * (the left one on a tie). Null when the racks stand side by side, so each end
 * leaves on the side facing the other.
 */
export function commonSide(first: ExitChoice, second: ExitChoice): RackSide | null {
  if (first.x >= second.x + second.width || second.x >= first.x + first.width) return null;
  const length = (side: RackSide) =>
    lengthOf(first[side].points) +
    lengthOf(cableRoute(first[side].exit, side, second[side].exit, side)) +
    lengthOf(second[side].points);
  return length('right') < length('left') ? 'right' : 'left';
}

const choiceOf = (end: MountedEnd): ExitChoice => ({
  x: end.rack.x,
  width: rackBox(end.rack.spec, end.rack.faces).width,
  left: exitLeg(end, 'left'),
  right: exitLeg(end, 'right'),
});

/** Room between a badge and the rack it stands beside. */
const MARK_GAP_PX = 6;
/** How far apart badges stacked one over the other stand: an in-rack badge is 17 px high. */
const RACK_BADGE_PX = 18;

/**
 * Where the badge of a cable that stays in one rack stands to name the device
 * at `end`, so that no two such badges of one device's cables meet, worked out
 * from that end alone:
 * - beside the rack, at the height of the end's handle, on the side of:
 *   - with one face shown: a half-width device's own half (the two of a unit
 *     stand on opposite sides), else the side nearer the handle;
 *   - with both faces shown: the face (front on the left, rear on the right),
 *     so a device on the front never meets one on the rear; the two halves of
 *     one unit then share the side and split the unit's top row, the left half
 *     standing on its middle and the right half hanging from it (a row is
 *     36 px, an in-rack badge 17 px);
 * - a vertical strip's socket: over the rack when the strip's middle is in its
 *   upper half, else under it, at the strip, reaching away from the middle of
 *   the rack (both faces: from the face's side); strips of one channel on the
 *   same end of the rack stack away from it, the nearest to that end first.
 *   Strips thus never meet a device's badge beside the rack, and the strips
 *   of one rack reach or stack apart.
 */
function endMark({ rack, mount, handle }: MountedEnd): RackEndMark {
  const box = { x: rack.x, y: rack.y, ...rackBox(rack.spec, rack.faces) };
  const both = rack.faces.length > 1;
  const faceSide: RackSide = mount.face === 'rear' ? 'right' : 'left';
  const nearer: RackSide = handle.x < box.x + box.width / 2 ? 'left' : 'right';
  if (mount.side) {
    const upper = (strip: { slot: number; units: number }) =>
      rack.y + unitTop(strip.slot) + (strip.units * RACK_UNIT_PX) / 2 < box.y + box.height / 2;
    const over = upper(mount);
    // The strips of one channel on the same end of the rack stack away from it, the nearest first.
    const before = rack.strips.filter(
      strip =>
        strip.face === mount.face &&
        strip.side === mount.side &&
        upper(strip) === over &&
        (over ? strip.slot > mount.slot : strip.slot < mount.slot),
    ).length;
    const step = before * RACK_BADGE_PX;
    return {
      x: handle.x,
      y: over ? box.y - MARK_GAP_PX - step : box.y + box.height + MARK_GAP_PX + step,
      reach: both ? faceSide : mount.side,
      stand: over ? 'above' : 'below',
    };
  }
  const reach = both ? faceSide : (mount.half ?? nearer);
  const x = reach === 'left' ? box.x - MARK_GAP_PX : box.x + box.width + MARK_GAP_PX;
  if (both && mount.half) {
    const middle = rack.y + unitTop(mount.slot) + RACK_UNIT_PX / 2;
    return mount.half === 'left'
      ? { x, y: middle - 0.5, reach, stand: 'above' }
      : { x, y: middle + 0.5, reach, stand: 'below' };
  }
  return { x, y: handle.y, reach, stand: 'beside' };
}

/**
 * The route of a cable with at least one end on a mounted device. Both ends in
 * one rack: the whole route. Otherwise each mounted end's way out of its rack,
 * on the side facing the other end's handle, or on one common side when the
 * two racks stand over each other.
 */
export function rackCableRoute(source: CableEnd, target: CableEnd): RackCableRoute {
  if (isMounted(source) && isMounted(target)) {
    if (source.rackId === target.rackId) {
      const { rack } = source;
      return {
        inside: true,
        points: offset(insideRoute(source, target), { x: rack.x, y: rack.y }),
        box: { x: rack.x, y: rack.y, ...rackBox(rack.spec, rack.faces) },
        ends: { source: endMark(source), target: endMark(target) },
      };
    }
    const from = choiceOf(source);
    const to = choiceOf(target);
    const side = commonSide(from, to);
    if (side) return { inside: false, source: from[side], target: to[side] };
    return {
      inside: false,
      source: from[sideTowards(source.rack, target.handle)],
      target: to[sideTowards(target.rack, source.handle)],
    };
  }
  return {
    inside: false,
    source: isMounted(source) ? exitLeg(source, sideTowards(source.rack, isMounted(target) ? target.handle : target.point)) : null,
    target: isMounted(target) ? exitLeg(target, sideTowards(target.rack, isMounted(source) ? source.handle : source.point)) : null,
  };
}

// ─── Handed to each cable once per graph ────────────────────────────────────

/** What a cable needs to know about one of its ends on a mounted device; the rack's place comes from the device's own. */
export interface RackedEnd {
  rackId: string;
  spec: Pick<RackSpec, 'size' | 'width'>;
  faces: RackFace[];
  strips: StripRows[];
  mount: PlacedMount;
  /** Equal keys describe the same end. */
  key: string;
}

/** What a cable carries about its ends in racks, under `RACK_CABLE_KEY` in the data React Flow draws it with. */
export interface RackCable {
  source?: RackedEnd;
  target?: RackedEnd;
  /**
   * A cable inside one rack that joins the same two devices as others: its
   * place among them (from 1; the first has none), so each stands its badge
   * in a column of its own.
   */
  parallel?: number;
}

/** The key cables carry `RackCable` under. Never saved. */
export const RACK_CABLE_KEY = 'drawnRack';

type RackDevice = { id: string; name: string; type: HardwareType | string; parent_id?: string | null; details?: unknown };

/**
 * Each mounted device's rack and mount, by device id: one pass over the build
 * per change of it, so no cable looks at its rack on a frame of a drag. Devices
 * in a classic rack are left out.
 */
export function rackedEnds(hardware: readonly RackDevice[]): Map<string, RackedEnd> {
  const racks = new Map<string, RackDevice[]>();
  for (const node of hardware) if (node.type === 'rack') racks.set(node.id, []);
  for (const node of hardware) {
    if (node.parent_id && isRackable(node.type)) racks.get(node.parent_id)?.push(node);
  }
  const ends = new Map<string, RackedEnd>();
  for (const rack of hardware) {
    const devices = racks.get(rack.id);
    if (!devices || devices.length === 0) continue;
    const spec = rackSpecOf(rack.details);
    // A classic rack holds cards, and their cables are ordinary card cables.
    if (spec.style === 'classic') continue;
    const faces = facesOf(spec, devices);
    const contents = rackContents(spec, devices);
    const given = placeUnplaced(spec, contents);
    const slotOf = (id: string) => contents.mounts.get(id)?.slot ?? given.get(id);
    const strips: StripRows[] = [];
    for (const device of devices) {
      const mount = contents.mounts.get(device.id) as Mount;
      const slot = slotOf(device.id);
      if (mount.side && slot !== undefined) strips.push({ face: mount.face, side: mount.side, slot, units: mount.units });
    }
    const shared = `${rack.id}|${spec.size}|${spec.width}|${faces.join('+')}|${strips.map(strip => `${strip.face}${strip.side}${strip.slot}:${strip.units}`).join(',')}`;
    for (const device of devices) {
      const slot = slotOf(device.id);
      if (slot === undefined) continue;
      const mount: PlacedMount = { ...(contents.mounts.get(device.id) as Mount), slot };
      ends.set(device.id, {
        rackId: rack.id,
        spec,
        faces,
        strips,
        mount,
        key: `${shared}|${slot}|${mount.units}|${mount.face}|${mount.half}|${mount.side}`,
      });
    }
  }
  return ends;
}

const drawnCables = new WeakMap<Edge, { key: string; edge: Edge }>();

/**
 * The cables with what they need of their racks in their data. A cable whose
 * ends did not change gets the object it got before, so it does not render again.
 */
export function withRackCables(edges: Edge[], ends: ReadonlyMap<string, RackedEnd>): Edge[] {
  if (ends.size === 0) return edges;
  const parallel = parallelRanks(edges, ends);
  return edges.map(edge => {
    const source = ends.get(edge.source);
    const target = ends.get(edge.target);
    if (!source && !target) return edge;
    const rank = parallel.get(edge.id) ?? 0;
    const key = `${source?.key ?? ''}\u0000${target?.key ?? ''}\u0000${rank}`;
    const drawn = drawnCables.get(edge);
    if (drawn && drawn.key === key) return drawn.edge;
    const cable: RackCable = { ...(source ? { source } : {}), ...(target ? { target } : {}), ...(rank ? { parallel: rank } : {}) };
    const next = { ...edge, data: { ...edge.data, [RACK_CABLE_KEY]: cable } };
    drawnCables.set(edge, { key, edge: next });
    return next;
  });
}

/** Where a handle comes in the order of parallel cables: the uplink, the extra NICs, the ports, the BMC, power. */
function handleOrder(handle: string): [number, number] {
  const number = Number(/\d+$/.exec(handle)?.[0] ?? 0);
  if (handle === 'target-0') return [0, 0];
  if (handle.startsWith('nic-')) return [1, number];
  if (/^eth\d+$/.test(handle)) return [2, number];
  if (handle === 'bmc') return [3, 0];
  if (handle.startsWith(POWER_IN_PREFIX)) return [4, number];
  return [5, number];
}

/**
 * The place of each cable inside one rack among the cables joining the same
 * two devices, by edge id, for groups of two or more (the first gets 0): in
 * the order of their handles on the device with the lower id, then on the
 * other, so it is the same whichever end is pointed at.
 */
function parallelRanks(edges: readonly Edge[], ends: ReadonlyMap<string, RackedEnd>): Map<string, number> {
  const groups = new Map<string, Array<{ id: string; order: number[] }>>();
  for (const edge of edges) {
    const source = ends.get(edge.source);
    const target = ends.get(edge.target);
    if (!source || !target || source.rackId !== target.rackId) continue;
    const sourceHandle = edge.sourceHandle || 'eth0';
    const targetHandle = edge.targetHandle || 'target-0';
    const [first, second] = edge.source < edge.target ? [sourceHandle, targetHandle] : [targetHandle, sourceHandle];
    const pair = edge.source < edge.target ? `${edge.source}\u0000${edge.target}` : `${edge.target}\u0000${edge.source}`;
    const group = groups.get(pair);
    const entry = { id: edge.id, order: [...handleOrder(first), ...handleOrder(second)] };
    if (group) group.push(entry);
    else groups.set(pair, [entry]);
  }
  const ranks = new Map<string, number>();
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    group.sort((a, b) => {
      for (let i = 0; i < a.order.length; i++) if (a.order[i] !== b.order[i]) return a.order[i] - b.order[i];
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    });
    group.forEach((entry, rank) => ranks.set(entry.id, rank));
  }
  return ranks;
}

/**
 * A mounted end as the router takes it, from what the cable was handed and the
 * device's place on the canvas: its rack stands where the device's panel says.
 */
export function mountedEndOf(end: RackedEnd, device: Point, handle: string, at: Point): MountedEnd {
  const panel = mountRect(end.spec, end.faces, end.mount) as Rect;
  return {
    rackId: end.rackId,
    rack: { x: device.x - panel.x, y: device.y - panel.y, spec: end.spec, faces: end.faces, strips: end.strips },
    mount: end.mount,
    handle: { side: panelHandleSide(handle, end.mount), x: at.x, y: at.y },
  };
}
