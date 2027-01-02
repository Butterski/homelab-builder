import type { HardwareNode, HardwareType } from '../../../types';
import { buildLayoutGraph } from '../lib/layout/from-flow';
import type { LayoutEdge, LayoutGraph, LayoutNode, Medium } from '../lib/layout/types';
import type { Plan } from '../lib/planner/types';
import { mountOf, mountRect, panelHandles, rackBox, rackSpecOf, type RackFace } from '../lib/rack/geometry';

// Networks for the tests of the layout engine and of the cable router.

export const HUBS = new Set<HardwareType>(['router', 'switch', 'firewall', 'modem', 'server_v2', 'vps']);
const DEFAULT_SOCKETS: Partial<Record<HardwareType, number>> = { ups: 6, pdu: 8, power_outlet: 2 };
/** A 19-inch rack drawn from the front only. */
export const RACK_WIDTH = rackBox(rackSpecOf({}), ['front']).width;

export function card(id: string, type: HardwareType, extra: Partial<LayoutNode> = {}): LayoutNode {
  const sockets = DEFAULT_SOCKETS[type];
  if (sockets !== undefined) {
    // A power source: sockets along the bottom, no network port.
    const outputs = extra.powerOutputs ?? sockets;
    return {
      id,
      type,
      name: id,
      x: 0,
      y: 0,
      width: outputs * 16 > 192 ? Math.max(220, outputs * 16) : 220,
      height: 100,
      estimated: false,
      ports: 1,
      spreadPorts: false,
      zoneRoot: false,
      powerInputs: type === 'power_outlet' ? 0 : 1,
      powerOutputs: outputs,
      networkPorts: false,
      ...extra,
    };
  }
  const hub = HUBS.has(type);
  const ports = extra.ports ?? (hub ? (type === 'switch' ? 8 : 4) : 1);
  return {
    id,
    type,
    name: id,
    x: 0,
    y: 0,
    width: hub ? Math.max(220, ports * 16 > 192 ? ports * 16 : 220) : 220,
    height: hub ? 100 : 200,
    estimated: false,
    ports,
    spreadPorts: hub,
    zoneRoot: false,
    ...extra,
  };
}

/** The rack settings each rack of a test was made with, so its devices can be mounted in it. */
const rackDetails = new Map<string, { details: Record<string, unknown>; faces: RackFace[] }>();

export function rack(id: string, units: number, faces: RackFace[] = ['front'], details: Record<string, unknown> = {}): LayoutNode {
  const all = { rack_size: units, ...details };
  rackDetails.set(id, { details: all, faces });
  const spec = rackSpecOf(all);
  return card(id, 'rack', { ...rackBox(spec, faces), ports: 1, spreadPorts: false, rack: { spec, faces } });
}

/** `node` mounted in a rack: in slot `slot` (0 is the top), on the front at full width unless `mount` says otherwise. */
export function mounted(node: LayoutNode, rackId: string, slot: number, mount: Record<string, unknown> = {}): LayoutNode {
  const { details, faces } = rackDetails.get(rackId)!;
  const spec = rackSpecOf(details);
  const own = { ports: node.ports, rack_position: slot, ...mount };
  const place = { ...mountOf(node.type, own), slot };
  const rect = mountRect(spec, faces, place)!;
  return { ...node, parentId: rackId, ...rect, panel: { mount: place, handles: panelHandles(node.type, own, place, rect) } };
}

/** A device in a rack slot (0 is the top). */
export const racked = (
  id: string,
  type: HardwareType,
  rackId: string,
  slot: number,
  extra: Partial<LayoutNode> = {},
  mount: Record<string, unknown> = {},
) => mounted(card(id, type, extra), rackId, slot, mount);

let nextEdge = 0;
export function cable(
  source: string,
  target: string,
  port = 0,
  medium: Medium = 'ethernet',
  handles: { source?: string; target?: string } = {},
): LayoutEdge {
  nextEdge += 1;
  return {
    id: `edge-${nextEdge}`,
    source,
    target,
    sourceHandle: handles.source ?? (medium === 'power' ? `pwr-out-${port}` : `eth${port}`),
    targetHandle: handles.target ?? (medium === 'power' ? 'pwr-in-0' : 'target-0'),
    medium,
  };
}

/** A device as the builder holds it, for graphs built the way the canvas builds them. */
export function device(id: string, type: HardwareType, extra: Partial<HardwareNode> = {}): HardwareNode {
  return { id, type, name: id, x: 0, y: 0, details: {}, vms: [], internal_components: [], ...extra } as HardwareNode;
}

/** A planner's output as the layout sees it before anything is on screen. */
export function planned({ nodes, edges }: Plan): LayoutGraph {
  return buildLayoutGraph(
    nodes.map(node => ({
      hardware: node as unknown as HardwareNode,
      x: node.x,
      y: node.y,
      parentId: node.parent_id,
    })),
    edges.map((edge, index) => ({
      id: `planned-${index}`,
      source: edge.source,
      target: edge.target,
      sourceHandle: edge.source_handle,
      targetHandle: edge.target_handle,
      type: edge.type,
    })),
  );
}

/** A small deterministic generator, so a failure can be reproduced from its seed. */
export function random(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * A network as people build them, only messier: one or two routers, switches
 * and firewalls below them, devices of every height, access points with Wi-Fi
 * clients, cables drawn in either direction, two UPSes, a loose device, and in
 * some seeds a rack with a few of the hubs in it.
 */
export function randomNetwork(seed: number, size: number, options = { racks: true }): LayoutGraph {
  const next = random(seed);
  const pick = <T,>(items: T[]) => items[Math.floor(next() * items.length)];
  const leafTypes: HardwareType[] = ['pc', 'nas', 'minipc', 'sbc', 'console'];
  const nodes: LayoutNode[] = [];
  const edges: LayoutEdge[] = [];
  let serial = 0;
  const newId = () => `n${String(serial++).padStart(3, '0')}`;

  // In some seeds the first few hubs below the routers go into a rack.
  const rackId = options.racks && next() < 0.4 ? 'rack' : null;
  let slotsLeft = rackId ? 2 + Math.floor(next() * 3) : 0;
  // Half the racks are drawn with their rear, and a hub goes in at full or half
  // width, on the front or the rear.
  const faces: RackFace[] = rackId && next() < 0.5 ? ['front', 'rear'] : ['front'];
  const mounts: Array<Record<string, unknown>> = [
    {},
    { rack_half: 'left' },
    { rack_half: 'right' },
    ...(faces.length > 1 ? [{ rack_face: 'rear' }, { rack_face: 'rear', rack_half: 'left' }, { rack_face: 'rear', rack_half: 'right' }] : []),
  ];
  if (rackId) nodes.push(rack(rackId, 12, faces));
  /** The slot the next hub goes into, while the rack has room. */
  const inRack = (): number | null => {
    if (!rackId || slotsLeft === 0) return null;
    slotsLeft -= 1;
    return slotsLeft * 2;
  };

  /** Ports with nothing plugged in yet, per device that others can hang from. */
  const freePorts = new Map<string, number[]>();
  const addHub = (type: HardwareType, slot: number | null = null) => {
    const id = newId();
    const ports = pick([4, 8, 16, 24]);
    const hub = card(id, type, {
      ports,
      height: 80 + Math.floor(next() * 4) * 20,
      zoneRoot: type === 'firewall',
    });
    nodes.push(slot === null || !rackId ? hub : mounted(hub, rackId, slot, pick(mounts)));
    freePorts.set(id, Array.from({ length: ports }, (_, index) => index));
    return id;
  };
  const leaf = (type: HardwareType) => {
    const id = newId();
    nodes.push(
      card(id, type, { height: 100 + Math.floor(next() * 8) * 40, width: next() < 0.3 ? 244 : 220 }),
    );
    return id;
  };
  /** Plugs `child` into `parent`, now and then drawn from the device up to the hub. */
  const plug = (parent: string, child: string, port: number, medium: Medium = 'ethernet') => {
    edges.push(
      next() < 0.12
        ? cable(child, parent, 0, medium, { source: 'target-0', target: `eth${port}` })
        : cable(parent, child, port, medium),
    );
  };

  const routers = 1 + Math.floor(next() * 2);
  for (let i = 0; i < routers; i++) addHub('router');
  while (nodes.length < size) {
    const open = [...freePorts.entries()].filter(([, ports]) => ports.length > 0);
    if (open.length === 0) break;
    const [parent, ports] = pick(open);
    const port = ports.splice(Math.floor(next() * ports.length), 1)[0];
    const roll = next();
    if (roll < 0.3) {
      plug(parent, addHub(next() < 0.15 ? 'firewall' : 'switch', inRack()), port);
    } else if (roll < 0.4) {
      const accessPoint = leaf('access_point');
      plug(parent, accessPoint, port);
      const clients = Math.floor(next() * 4);
      for (let i = 0; i < clients; i++) plug(accessPoint, leaf(pick(['pc', 'console'])), 0, 'wireless');
    } else {
      plug(parent, leaf(pick(leafTypes)), port);
    }
  }
  // A few power feeds across the tree, and a device without any cable.
  const fed = nodes.filter(node => !HUBS.has(node.type) && node.type !== 'rack');
  for (let i = 0; i < 2 && fed.length > 0; i++) {
    const ups = `ups${i}`;
    nodes.push(card(ups, 'ups', { ports: 4 }));
    for (let port = 0; port < 2; port++) edges.push(cable(ups, pick(fed).id, port, 'power'));
  }
  nodes.push(card('loose', 'pc'));
  // Start from a mess. Devices in the rack keep their slot.
  for (const node of nodes) {
    if (node.parentId) continue;
    node.x = Math.floor(next() * 4000);
    node.y = Math.floor(next() * 3000);
  }
  return { nodes, edges: dedupe(edges) };
}

/** At most one cable per pair of devices, as the canvas enforces. */
function dedupe(edges: LayoutEdge[]): LayoutEdge[] {
  const seen = new Set<string>();
  return edges.filter(edge => {
    const key = [edge.source, edge.target].toSorted().join('|');
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

