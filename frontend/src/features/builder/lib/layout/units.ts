import type { HardwareType } from '../../../../types';
import type { LayoutEdge, LayoutGraph, LayoutNode, Medium, Point, Rect, Side } from './types';
import { isSecondaryHandle, topHandleLeft } from '../interface-handles';
import {
  POWER_IN_PREFIX,
  POWER_OUT_PREFIX,
  powerHandleIndex,
  powerInputLeft,
  powerOutputLeft,
} from '../power-ports';
import { exitLeg, panelHandleSide, type Leg, type MountedEnd, type RackPlace, type StripRows } from '../rack/cables';

/**
 * A unit is what the layout moves as one piece: a card, or a rack together
 * with everything in it. Devices never move inside their rack, and a cable
 * between two devices of the same rack plays no part in the layout.
 */
export interface Unit {
  /** The id of the card or rack. */
  id: string;
  type: HardwareType;
  name: string;
  isRack: boolean;
  /** Size of the box around the node and, for a classic rack, around the cards that stick out of it. */
  width: number;
  height: number;
  /** Where the node itself sits inside that box. */
  nodeDX: number;
  nodeDY: number;
  /** Where the box is now. */
  x: number;
  y: number;
  /** Every card in the unit, relative to the box. A rack's own frame comes first. */
  cards: Array<Rect & { nodeId: string }>;
  zoneRoot: boolean;
  estimated: boolean;
}

/**
 * How a cable on a device in a rack leaves the rack (lib/rack/cables.ts), on
 * either side, relative to the unit's box. It takes the side facing the other
 * end.
 */
export interface RackExit {
  left: Leg;
  right: Leg;
  /** The handle on the panel. */
  handleAt: Point;
  /** The middle of the rack: the other end left of it is on the left. */
  middleX: number;
}

/** One end of a cable: which card and port it is attached to, and where that is in the unit's box. */
export interface LinkEnd {
  unit: string;
  node: string;
  handle: string;
  /** The edge the cable leaves from. For a device in a rack, the side of its usual exit. */
  side: Side;
  /** An output (a port, a socket): it is drawn above the input it feeds. */
  out: boolean;
  /** Port number for an output; -1 for an input. */
  port: number;
  /** Where the cable leaves the unit: the handle of a card, the usual exit of a rack. */
  at: Point;
  /** Set for a device in a rack: its exits on both sides. */
  rack?: RackExit;
}

/** A cable between two different units, as drawn: `from` is the edge's source. */
export interface Link {
  id: string;
  medium: Medium;
  from: LinkEnd;
  to: LinkEnd;
}

export interface UnitGraph {
  units: Map<string, Unit>;
  /** Unit ids in a stable order: by id, so input order never matters. */
  order: string[];
  links: Link[];
  /** Which unit a node belongs to. */
  unitOf: Map<string, string>;
  /** What each node is called, and what it is. */
  devices: Map<string, Pick<LayoutNode, 'name' | 'type'>>;
}

/** The handle on top of a card. Power inputs sit on top too; every other handle is on the bottom edge. */
export const TOP_HANDLE = 'target-0';

/** Distance of a cable's end from the card edge, from the size of the handle elements. */
const TOP_ANCHOR = 3;
const HUB_PORT_ANCHOR = 4;
const SINGLE_PORT_ANCHOR = 6;

function portOfHandle(handle: string): number {
  const socket = powerHandleIndex(handle, POWER_OUT_PREFIX);
  if (socket >= 0) return socket;
  const match = /^eth(\d+)$/.exec(handle);
  return match ? Number(match[1]) : 0;
}

/** Where a cable attached to `handle` ends, relative to the card's top-left corner. */
function handleAnchor(node: LayoutNode, handle: string): Point {
  const input = powerHandleIndex(handle, POWER_IN_PREFIX);
  if (input >= 0) {
    const count = Math.max(node.powerInputs ?? 0, input + 1);
    const left = powerInputLeft(input, count, node.networkPorts ?? true);
    return { x: (node.width * left) / 100, y: -TOP_ANCHOR };
  }
  const socket = powerHandleIndex(handle, POWER_OUT_PREFIX);
  if (socket >= 0) {
    const count = Math.max(node.powerOutputs ?? 0, socket + 1);
    return { x: (node.width * powerOutputLeft(socket, count)) / 100, y: node.height + HUB_PORT_ANCHOR };
  }
  if (isSecondaryHandle(handle)) return { x: (node.width * topHandleLeft(handle)) / 100, y: -TOP_ANCHOR };
  if (handle === TOP_HANDLE) return { x: node.width / 2, y: -TOP_ANCHOR };
  if (!node.spreadPorts) return { x: node.width / 2, y: node.height + SINGLE_PORT_ANCHOR };
  const port = Math.min(portOfHandle(handle), Math.max(0, node.ports - 1));
  return { x: (node.width * (port + 1)) / (node.ports + 1), y: node.height + HUB_PORT_ANCHOR };
}

/** A handle of a mounted device relative to its panel: as `panelHandles` placed it, else the middle of its edge. */
function panelAnchor(node: LayoutNode, handle: string): { side: MountedEnd['handle']['side']; x: number; y: number } {
  const panel = node.panel as NonNullable<LayoutNode['panel']>;
  const found = panel.handles.find(entry => entry.id === handle);
  if (found) return found;
  const side = panelHandleSide(handle, panel.mount);
  if (side === 'left' || side === 'right') return { side, x: side === 'left' ? 0 : node.width, y: node.height / 2 };
  return { side, x: node.width / 2, y: side === 'top' ? 0 : node.height };
}

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);

/** Groups nodes into units and keeps the cables that run between different units. */
export function buildUnits(graph: LayoutGraph): UnitGraph {
  const byId = new Map(graph.nodes.map(node => [node.id, node]));
  const childrenOf = new Map<string, LayoutNode[]>();
  for (const node of graph.nodes) {
    const rack = node.parentId ? byId.get(node.parentId) : undefined;
    if (!rack) continue;
    childrenOf.set(rack.id, [...(childrenOf.get(rack.id) ?? []), node]);
  }

  const units = new Map<string, Unit>();
  const unitOf = new Map<string, string>();
  /** Where each node sits inside its unit's box. */
  const offsetOf = new Map<string, Point>();
  /** Each rack that has its settings, where it stands in its own box. */
  const placeOf = new Map<string, RackPlace>();

  for (const node of graph.nodes) {
    // A device whose rack is missing from the graph is laid out on its own.
    if (node.parentId && byId.has(node.parentId)) continue;

    const members = (childrenOf.get(node.id) ?? []).toSorted((a, b) => a.id.localeCompare(b.id));
    // A panel fits its rack. A card in a classic rack is kept inside it by
    // React Flow; one wider than the rack ends up sticking out on the left, and
    // the unit's box takes it in.
    const placed = members.map(member => ({
      node: member,
      x: member.panel ? member.x : clamp(member.x, 0, node.width - member.width),
      y: member.panel ? member.y : clamp(member.y, 0, node.height - member.height),
    }));
    const left = Math.min(0, ...placed.map(member => member.x));
    const top = Math.min(0, ...placed.map(member => member.y));
    /** How far what sticks out reaches left of and above the node. */
    const dx = Math.max(0, -left);
    const dy = Math.max(0, -top);
    const right = Math.max(node.width, ...placed.map(member => member.x + member.node.width));
    const bottom = Math.max(node.height, ...placed.map(member => member.y + member.node.height));
    const unit: Unit = {
      id: node.id,
      type: node.type,
      name: node.name,
      isRack: node.type === 'rack',
      width: right - left,
      height: bottom - top,
      nodeDX: dx,
      nodeDY: dy,
      x: node.x + left,
      y: node.y + top,
      cards: [{ nodeId: node.id, x: dx, y: dy, width: node.width, height: node.height }],
      zoneRoot: node.zoneRoot,
      estimated: node.estimated || members.some(member => member.estimated),
    };
    unitOf.set(node.id, node.id);
    offsetOf.set(node.id, { x: dx, y: dy });
    for (const member of placed) {
      const x = member.x + dx;
      const y = member.y + dy;
      unit.cards.push({ nodeId: member.node.id, x, y, width: member.node.width, height: member.node.height });
      unitOf.set(member.node.id, node.id);
      offsetOf.set(member.node.id, { x, y });
    }
    // An elevation holds panels only, so its box is the rack's own.
    if (node.rack) {
      const strips: StripRows[] = [];
      for (const member of members) {
        const mount = member.panel?.mount;
        if (mount?.side) strips.push({ face: mount.face, side: mount.side, slot: mount.slot, units: mount.units });
      }
      placeOf.set(node.id, { x: 0, y: 0, spec: node.rack.spec, faces: node.rack.faces, strips });
    }
    units.set(unit.id, unit);
  }

  const end = (nodeId: string, handle: string): LinkEnd | null => {
    const node = byId.get(nodeId);
    const unit = unitOf.get(nodeId);
    const offset = offsetOf.get(nodeId);
    if (!node || !unit || !offset) return null;
    // Uplink, extra NICs, BMC and power inputs take a cable in; every other handle gives one out.
    const out = !(handle === TOP_HANDLE || handle.startsWith(POWER_IN_PREFIX) || isSecondaryHandle(handle));
    const port = out ? portOfHandle(handle) : -1;
    const rack = node.panel && node.parentId ? placeOf.get(node.parentId) : undefined;
    if (node.panel && rack) {
      const anchor = panelAnchor(node, handle);
      const mounted: MountedEnd = {
        rackId: unit,
        rack,
        mount: node.panel.mount,
        handle: { side: anchor.side, x: offset.x + anchor.x, y: offset.y + anchor.y },
      };
      const exits: RackExit = {
        left: exitLeg(mounted, 'left'),
        right: exitLeg(mounted, 'right'),
        handleAt: { x: mounted.handle.x, y: mounted.handle.y },
        middleX: (units.get(unit) as Unit).width / 2,
      };
      const usual = exits.right;
      return { unit, node: nodeId, handle, side: usual.side, out, port, at: usual.exit, rack: exits };
    }
    const anchor = handleAnchor(node, handle);
    return {
      unit,
      node: nodeId,
      handle,
      side: out ? 'bottom' : 'top',
      out,
      port,
      at: { x: offset.x + anchor.x, y: offset.y + anchor.y },
    };
  };

  const links: Link[] = [];
  for (const edge of graph.edges.toSorted(compareEdges)) {
    const from = end(edge.source, edge.sourceHandle);
    const to = end(edge.target, edge.targetHandle);
    if (!from || !to || from.unit === to.unit) continue;
    links.push({ id: edge.id, medium: edge.medium, from, to });
  }

  return { units, order: [...units.keys()].sort(), links, unitOf, devices: byId };
}

/** The lowest a cable on this end leaves its unit, whichever side it takes. */
export function exitHeight(end: LinkEnd): number {
  return end.rack ? Math.max(end.rack.left.exit.y, end.rack.right.exit.y) : end.at.y;
}

/** Edge ids change on every save, so cables are ordered by what they connect. */
function compareEdges(a: LayoutEdge, b: LayoutEdge): number {
  return (
    a.source.localeCompare(b.source) ||
    a.target.localeCompare(b.target) ||
    a.sourceHandle.localeCompare(b.sourceHandle) ||
    a.targetHandle.localeCompare(b.targetHandle)
  );
}
