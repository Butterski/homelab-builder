import type { Node } from '@xyflow/react';
import type { HardwareNode, HardwareSpec } from '../../../../types';
import { estimateNodeSize } from '../layout/from-flow';
import {
  classicMountRect,
  classicSlotOf,
  deviceUnitsOf,
  isClassicMountable,
  isClassicRack,
  isRackable,
  mountOf,
  mountRect,
  rackBox,
  rackSpecOf,
  type RackFace,
  type RackSpec,
} from './geometry';
import {
  facesOf,
  fitsAt,
  nearestFreeSlot,
  nearestFreeStripSlot,
  placeUnplaced,
  rackContents,
  stripsClash,
  wantOf,
  type Block,
  type Strip,
} from './occupancy';

// Racks and the devices mounted in them as React Flow nodes. One function makes
// the node of every device, rack or mounted device, for the builder's store,
// a build loaded from the server, a proposal under review and a shared canvas:
// a rack is as large as its elevation, a mounted device sits exactly on its
// units, and racks come before their devices. A classic rack (rack_style
// 'classic') is the column of full cards it was before the elevation: its
// cards stay inside it (extent 'parent'), at the row their rack_position (else
// their stored y) gives, and no load repair touches it.

/** A rack as its devices see it: its settings and the faces it is drawn with. */
export interface RackLayout {
  spec: RackSpec;
  faces: RackFace[];
}

/** The devices mounted in each rack, by rack id, in the order given. */
export function devicesByRack(hardware: readonly HardwareNode[]): Map<string, HardwareNode[]> {
  const byRack = new Map<string, HardwareNode[]>();
  for (const node of hardware) {
    if (!node.parent_id) continue;
    const list = byRack.get(node.parent_id);
    if (list) list.push(node);
    else byRack.set(node.parent_id, [node]);
  }
  return byRack;
}

/** Whether a device of this type goes into a rack of this style: a classic rack takes a VPS and parts too. */
export function canMountIn(type: HardwareNode['type'] | string, spec: Pick<RackSpec, 'style'>): boolean {
  return spec.style === 'classic' ? isClassicMountable(type) : isRackable(type);
}

export function rackLayoutOf(rack: Pick<HardwareNode, 'details'>, devices: readonly HardwareNode[]): RackLayout {
  const spec = rackSpecOf(rack.details);
  return { spec, faces: facesOf(spec, devices.filter(device => canMountIn(device.type, spec))) };
}

/** The layout of every rack, by id. */
export function rackLayouts(hardware: readonly HardwareNode[]): Map<string, RackLayout> {
  const byRack = devicesByRack(hardware);
  const layouts = new Map<string, RackLayout>();
  for (const node of hardware) {
    if (node.type === 'rack') layouts.set(node.id, rackLayoutOf(node, byRack.get(node.id) ?? []));
  }
  return layouts;
}

/** Where a mounted device is drawn inside its rack; null when it is not mounted in a rack of `layouts`. */
export function mountedPosition(
  node: Pick<HardwareNode, 'type' | 'details' | 'parent_id' | 'y'>,
  layouts: ReadonlyMap<string, RackLayout>,
): { x: number; y: number } | null {
  const layout = node.parent_id ? layouts.get(node.parent_id) : undefined;
  if (!layout || !canMountIn(node.type, layout.spec)) return null;
  if (layout.spec.style === 'classic') {
    const rect = classicMountRect(classicSlotOf(node.details, node.y), deviceUnitsOf(node.type, node.details, 'classic'));
    return { x: rect.x, y: rect.y };
  }
  const rect = mountRect(layout.spec, layout.faces, mountOf(node.type, node.details, layout.spec.style));
  return rect ? { x: rect.x, y: rect.y } : null;
}

/** Whether a device stands in a classic rack: a full card kept inside the column. */
const inClassicRack = (node: Pick<HardwareNode, 'parent_id'>, layouts: ReadonlyMap<string, RackLayout>) =>
  !!node.parent_id && layouts.get(node.parent_id)?.spec.style === 'classic';

/** The React Flow node of a device, a rack or a mounted device. */
export function flowNodeOf(node: HardwareNode, layouts: ReadonlyMap<string, RackLayout>): Node {
  if (node.type === 'rack') {
    const layout = layouts.get(node.id) ?? rackLayoutOf(node, []);
    return {
      id: node.id,
      type: 'rack',
      position: { x: node.x, y: node.y },
      data: { label: node.name, ...node, rackFaces: layout.faces },
      style: rackBox(layout.spec, layout.faces),
      zIndex: -1,
    };
  }
  const mounted = mountedPosition(node, layouts);
  return {
    id: node.id,
    type: 'hardware',
    position: mounted ?? { x: node.x, y: node.y },
    data: { label: node.name, ...node },
    ...(mounted && node.parent_id ? { parentId: node.parent_id } : {}),
    ...(mounted && inClassicRack(node, layouts) ? { extent: 'parent' as const } : {}),
  };
}

/** The nodes of a whole build, racks first. */
export function flowNodesOf(hardware: readonly HardwareNode[]): Node[] {
  const layouts = rackLayouts(hardware);
  const racks = hardware.filter(node => node.type === 'rack');
  const rest = hardware.filter(node => node.type !== 'rack');
  return [...racks, ...rest].map(node => flowNodeOf(node, layouts));
}

/**
 * A device taken out of its rack: no place in one. It keeps rack_half, its
 * width, so it is half-width again when it is mounted again (the save checks
 * rack keys only on mounted devices).
 */
export function unmountedDetails(details: HardwareSpec | undefined): HardwareSpec {
  const next: HardwareSpec = { ...details };
  delete next.rack_position;
  delete next.rack_face;
  return next;
}

/** A card's place and size on the canvas. */
export interface CanvasBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** A card's box with its id. */
type PlacedBox = CanvasBox & { id: string };

/** Room kept free around a card that is set down. */
const ROOM_GAP_PX = 24;
/** Room between a rack and what is set down beside it. */
const BESIDE_GAP_PX = 40;

const apart = (a: CanvasBox, b: CanvasBox) =>
  a.x >= b.x + b.width + ROOM_GAP_PX ||
  b.x >= a.x + a.width + ROOM_GAP_PX ||
  a.y >= b.y + b.height + ROOM_GAP_PX ||
  b.y >= a.y + a.height + ROOM_GAP_PX;

const overlaps = (a: CanvasBox, b: CanvasBox) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

/**
 * Where a card may be set down, tried nearest first: right of and below the
 * point, in steps of 20 px, up to 1,200 px away. A step down costs two steps
 * to the right, so cards set down one after the other stand side by side.
 */
const ROOM_OFFSETS = (() => {
  const step = 20;
  const reach = 60;
  const offsets: { dx: number; dy: number; cost: number }[] = [];
  for (let across = 0; across <= reach; across++) {
    for (let down = 0; down <= reach; down++) offsets.push({ dx: across * step, dy: down * step, cost: across + 2 * down });
  }
  return offsets.sort((a, b) => a.cost - b.cost || a.dy - b.dy);
})();

/** Every card that stands on its own on the canvas: a rack as large as its drawing, any other card at its estimated size. */
function cardBoxes(hardware: readonly HardwareNode[], skip: ReadonlySet<string>): CanvasBox[] {
  const layouts = rackLayouts(hardware);
  const boxes: CanvasBox[] = [];
  for (const node of hardware) {
    if (skip.has(node.id) || (node.parent_id && layouts.has(node.parent_id))) continue;
    const layout = layouts.get(node.id);
    const size = layout ? rackBox(layout.spec, layout.faces) : estimateNodeSize(node);
    boxes.push({ x: node.x, y: node.y, width: size.width, height: size.height });
  }
  return boxes;
}

/**
 * The nearest free room for a card of `size` at or right of and below `point`:
 * where it overlaps no rack, no other card standing on its own and nothing in
 * `taken` (room already given in the same edit), with 24 px to spare. The
 * point itself when there is no such room within reach.
 */
export function freeRoomNear(
  hardware: readonly HardwareNode[],
  point: { x: number; y: number },
  size: { width: number; height: number },
  options: { taken?: readonly CanvasBox[]; skip?: ReadonlySet<string> } = {},
): { x: number; y: number } {
  const boxes = [...cardBoxes(hardware, options.skip ?? new Set()), ...(options.taken ?? [])];
  for (const offset of ROOM_OFFSETS) {
    const box = { x: point.x + offset.dx, y: point.y + offset.dy, ...size };
    if (boxes.every(other => apart(box, other))) return { x: box.x, y: box.y };
  }
  return { x: point.x, y: point.y };
}

/**
 * Where `card`, taken out of `rack`, is set down: the nearest free room right
 * of the rack, from `y` down (freeRoomNear). `hardware` is the build as the
 * rack is now drawn. The room given is added to `taken`, so cards set down in
 * one edit stand side by side.
 */
export function setDownBeside(
  hardware: readonly HardwareNode[],
  rack: Pick<HardwareNode, 'id' | 'x' | 'details'>,
  y: number,
  card: HardwareNode,
  taken: CanvasBox[] = [],
): { x: number; y: number } {
  const layout = rackLayoutOf(rack, devicesByRack(hardware).get(rack.id) ?? []);
  const size = estimateNodeSize(card);
  const at = freeRoomNear(hardware, { x: rack.x + rackBox(layout.spec, layout.faces).width + BESIDE_GAP_PX, y }, size, {
    taken,
    skip: new Set([card.id]),
  });
  taken.push({ ...at, ...size });
  return at;
}

/**
 * The devices of a build as the canvas holds them, once loaded:
 * - a mounted device without a unit takes the first gap that fits
 *   (placeUnplaced); one that fits nowhere is set down beside its rack;
 * - a mounted device stands where its units are, whatever x/y were stored.
 * What a save would refuse is left to repairClashes.
 * The same array comes back when nothing changes.
 */
export function settleRacks(hardware: HardwareNode[]): HardwareNode[] {
  const racks = new Map(hardware.filter(node => node.type === 'rack').map(node => [node.id, node]));
  const byRack = devicesByRack(hardware);
  const changes = new Map<string, HardwareNode>();
  // Room given to the cards set down, so that none lands on another.
  const taken: CanvasBox[] = [];

  for (const [rackId, devices] of byRack) {
    const rack = racks.get(rackId);
    const spec = rackSpecOf(rack?.details);
    if (!rack || spec.style === 'classic') continue;
    const keep = devices.filter(device => isRackable(device.type));
    const contents = rackContents(spec, keep);
    if (contents.unplaced.length === 0) continue;
    const placed = placeUnplaced(spec, contents);
    for (const device of contents.unplaced) {
      const original = keep.find(node => node.id === device.id) as HardwareNode;
      const slot = placed.get(device.id);
      if (slot !== undefined) {
        changes.set(device.id, { ...original, details: { ...original.details, rack_position: slot } });
        continue;
      }
      const at = setDownBeside(hardware, rack, rack.y, original, taken);
      changes.set(device.id, { ...original, ...at, parent_id: undefined, details: unmountedDetails(original.details) });
    }
  }

  return withMountedPositions(changes.size > 0 ? hardware.map(node => changes.get(node.id) ?? node) : hardware);
}

/**
 * Every device mounted in an elevation where its units are: their stored x/y
 * mean nothing. A classic rack's cards keep theirs: no load changes a classic build.
 */
function withMountedPositions(hardware: HardwareNode[]): HardwareNode[] {
  const layouts = rackLayouts(hardware);
  let moved = false;
  const placed = hardware.map(node => {
    if (inClassicRack(node, layouts)) return node;
    const at = mountedPosition(node, layouts);
    if (!at || (at.x === node.x && at.y === node.y)) return node;
    moved = true;
    return { ...node, x: at.x, y: at.y };
  });
  return moved ? placed : hardware;
}

/**
 * What older builds could hold and a save now refuses, repaired:
 * - a device that cannot be mounted (a VPS, a part) or whose rack is gone
 *   stands on its own, beside its rack;
 * - devices that take the same units: in node order, the first keeps its
 *   units, each later one moves to the nearest free units on its face (its
 *   channel, for a strip), or is set down beside the rack when there are none.
 * Accessories keep their units; a classic rack is left alone. The same array
 * comes back when nothing is wrong.
 */
export function repairClashes(hardware: HardwareNode[]): HardwareNode[] {
  const changes = new Map<string, HardwareNode>();
  // Room given to the cards set down, so that none lands on another.
  const taken: CanvasBox[] = [];
  // What cannot be in a rack (a VPS, a part, a device whose rack is gone) stands on its own.
  const racks = new Map(hardware.filter(node => node.type === 'rack').map(node => [node.id, node]));
  for (const [rackId, devices] of devicesByRack(hardware)) {
    const rack = racks.get(rackId);
    // A classic rack is left as it is, as before the elevation.
    if (rack && isClassicRack(rack.details)) continue;
    for (const device of devices) {
      if (rack && isRackable(device.type)) continue;
      const at = rack ? setDownBeside(hardware, rack, rack.y, device, taken) : { x: device.x, y: device.y };
      changes.set(device.id, { ...device, ...at, parent_id: undefined, details: unmountedDetails(device.details) });
    }
  }
  for (const rack of hardware) {
    if (rack.type !== 'rack' || isClassicRack(rack.details)) continue;
    const spec = rackSpecOf(rack.details);
    const devices = hardware.filter(node => node.parent_id === rack.id && isRackable(node.type));
    const contents = rackContents(spec, devices);
    const blocks: Block[] = contents.blocks.filter(block => block.kind === 'item');
    const strips: Strip[] = [];
    const out: HardwareNode[] = [];
    for (const device of devices) {
      const mount = contents.mounts.get(device.id);
      const top = mount?.slot;
      if (!mount || top === null || top === undefined) continue;
      let slot: number | null = top;
      if (mount.side) {
        const want = { units: mount.units, face: mount.face, side: mount.side };
        if (strips.some(strip => stripsClash({ ...want, slot: top }, strip))) {
          slot = nearestFreeStripSlot(spec, strips, want, top);
        }
        if (slot !== null) strips.push({ id: device.id, name: device.name, slot, ...want });
      } else {
        const want = wantOf(mount);
        if (!fitsAt(spec, blocks, want, top)) slot = nearestFreeSlot(spec, blocks, want, top);
        if (slot !== null) blocks.push({ id: device.id, name: device.name, slot, ...want });
      }
      if (slot === top) continue;
      if (slot !== null) {
        changes.set(device.id, { ...device, details: { ...device.details, rack_position: slot } });
        continue;
      }
      out.push(device);
    }
    for (const device of out) {
      const at = setDownBeside(hardware, rack, rack.y, device, taken);
      changes.set(device.id, { ...device, ...at, parent_id: undefined, details: unmountedDetails(device.details) });
    }
  }
  return changes.size > 0 ? withMountedPositions(hardware.map(node => changes.get(node.id) ?? node)) : hardware;
}

/** The ways a grown rack pushes: right when it grew wider, down when it grew taller. */
interface Ways {
  right: boolean;
  down: boolean;
}

/**
 * Where the cards that grown racks now reach move, by id: each card under a
 * grown rack moves just clear of it (24 px), right when the rack grew wider,
 * down when it grew taller (the shorter way when it grew both); a card it then
 * lands on moves on the same way, and so on. Nothing else moves, so showing
 * and hiding the rear moves a neighbour once, not a little further each time.
 */
function pushAside(nodes: readonly Node[], hardware: readonly HardwareNode[], grown: ReadonlyMap<string, Ways>) {
  const byId = new Map(hardware.map(node => [node.id, node]));
  const cards: PlacedBox[] = [];
  for (const node of nodes) {
    if (node.parentId) continue;
    // A rack is as large as its new box (what React Flow measured is the old one); a card as measured, else estimated.
    const device = byId.get(node.id);
    const size =
      node.type === 'rack' && typeof node.style?.width === 'number' && typeof node.style.height === 'number'
        ? { width: node.style.width, height: node.style.height }
        : node.measured?.width && node.measured.height
          ? { width: node.measured.width, height: node.measured.height }
          : device
            ? estimateNodeSize(device)
            : { width: 0, height: 0 };
    cards.push({ id: node.id, x: node.position.x, y: node.position.y, ...size });
  }
  const moves = new Map<string, { x: number; y: number }>();
  // The grown racks push first, from the left: one a rack on its left pushed
  // pushes from where it then stands.
  const pushers: { box: PlacedBox; ways: Ways }[] = [];
  for (const card of cards) {
    const ways = grown.get(card.id);
    if (ways) pushers.push({ box: card, ways });
  }
  pushers.sort((a, b) => a.box.x - b.box.x || a.box.y - b.box.y);
  // Pushes go right and down only, so the walk ends; the bound keeps it short.
  for (let index = 0; index < pushers.length && index < cards.length * 4; index++) {
    const { box: pusher, ways } = pushers[index];
    for (const card of cards) {
      if (card === pusher || !overlaps(card, pusher)) continue;
      const right = pusher.x + pusher.width + ROOM_GAP_PX - card.x;
      const down = pusher.y + pusher.height + ROOM_GAP_PX - card.y;
      if (ways.right && (!ways.down || right <= down)) card.x += right;
      else card.y += down;
      moves.set(card.id, { x: card.x, y: card.y });
      pushers.push({ box: card, ways });
    }
  }
  return moves;
}

/**
 * The nodes and devices after the layout of some racks changed (their size,
 * width, numbering or rear, or what is mounted in them): each rack gets its
 * new size and faces, each of its devices the place of its units. When a
 * rack's box grows, what it would reach moves out of its way (pushAside).
 * Objects that do not change are kept, and racks stay before their devices.
 */
export function relayoutRacks(
  nodes: Node[],
  hardware: HardwareNode[],
  rackIds: Iterable<string>,
): { nodes: Node[]; hardwareNodes: HardwareNode[] } {
  const wanted = new Set(rackIds);
  if (wanted.size === 0) return { nodes, hardwareNodes: hardware };
  const byRack = devicesByRack(hardware);
  const layouts = new Map<string, RackLayout>();
  for (const node of hardware) {
    if (node.type === 'rack' && wanted.has(node.id)) layouts.set(node.id, rackLayoutOf(node, byRack.get(node.id) ?? []));
  }

  const positions = new Map<string, { x: number; y: number }>();
  const hardwareNodes: HardwareNode[] = hardware.map(node => {
    if (!node.parent_id || !layouts.has(node.parent_id)) return node;
    const at = mountedPosition(node, layouts);
    if (!at) return node;
    positions.set(node.id, at);
    return at.x === node.x && at.y === node.y ? node : { ...node, x: at.x, y: at.y };
  });

  let parentBeforeChild = true;
  const seen = new Set<string>();
  const grown = new Map<string, Ways>();
  let next = nodes.map(node => {
    seen.add(node.id);
    const layout = layouts.get(node.id);
    if (layout && node.type === 'rack') {
      const box = rackBox(layout.spec, layout.faces);
      const faces = node.data.rackFaces;
      if (
        node.style?.width === box.width &&
        node.style?.height === box.height &&
        Array.isArray(faces) &&
        faces.join() === layout.faces.join()
      ) {
        return node;
      }
      const { width, height } = node.style ?? {};
      if (typeof width === 'number' && typeof height === 'number' && (box.width > width || box.height > height)) {
        grown.set(node.id, { right: box.width > width, down: box.height > height });
      }
      return { ...node, style: { ...node.style, ...box }, data: { ...node.data, rackFaces: layout.faces } };
    }
    const at = positions.get(node.id);
    if (!at) return node;
    if (node.parentId && !seen.has(node.parentId)) parentBeforeChild = false;
    // A card in a classic rack is kept inside it; a panel in an elevation can be dragged out.
    const classic = inClassicRack({ parent_id: node.parentId }, layouts);
    if (node.position.x === at.x && node.position.y === at.y && (node.extent === 'parent') === classic) return node;
    const moved: Node = { ...node, position: at };
    if (classic) moved.extent = 'parent';
    else delete moved.extent;
    return moved;
  });
  let placedHardware = hardwareNodes;
  if (grown.size > 0) {
    const moves = pushAside(next, hardwareNodes, grown);
    if (moves.size > 0) {
      next = next.map(node => {
        const at = moves.get(node.id);
        return at ? { ...node, position: at } : node;
      });
      placedHardware = hardwareNodes.map(node => {
        const at = moves.get(node.id);
        return at ? { ...node, ...at } : node;
      });
    }
  }
  const same = next.every((node, index) => node === nodes[index]);
  const sameHardware = placedHardware.every((node, index) => node === hardware[index]);
  return {
    nodes: !parentBeforeChild
      ? next.toSorted((a, b) => (a.type === 'rack' ? 0 : 1) - (b.type === 'rack' ? 0 : 1))
      : same
        ? nodes
        : next,
    hardwareNodes: sameHardware ? hardware : placedHardware,
  };
}
