import type { Edge } from '@xyflow/react';
import type { HardwareNode } from '../../../../types';
import { panelGeometry } from '../rack-art-data';
import {
  RACK_BODY_TOP,
  mountOf,
  mountRect,
  type Mount,
  type RackFace,
  type RackSide,
  type RackSpec,
  type Rect,
} from '../../lib/rack/geometry';
import {
  exitLeg,
  panelHandleSide,
  rackCableRoute,
  sideTowards,
  type MountedEnd,
  type Point,
  type StripRows,
} from '../../lib/rack/cables';
import type { ElevationThing } from './rack-view-model';

// The cables of the device selected in the rack view, read from the store
// when the cables or devices change, never on a drag frame.

/** One cable of the selected device, as its own handle and the other end. */
export interface CableEnd {
  handle: string;
  peerId: string;
  peerName: string;
  peerType: string;
  peerHandle: string | null;
  /** The rack the other end is mounted in, if any. */
  peerRackId: string | null;
  /** Where the other end stands on the canvas (its rack's corner when it is mounted): which side of the rack the cable leaves on. */
  peerAt: { x: number; y: number };
  power: boolean;
}

/** The cables of a device: its handle and the other end of each, from the store's cables and devices. */
export function cablesOfSelector(deviceId: string | null) {
  let edges: unknown = null;
  let nodes: unknown = null;
  let last: CableEnd[] = [];
  let lastKey = '';
  return (state: { edges: Edge[]; hardwareNodes: HardwareNode[] }): CableEnd[] => {
    if (!deviceId) return last;
    if (state.edges === edges && state.hardwareNodes === nodes) return last;
    edges = state.edges;
    nodes = state.hardwareNodes;
    const ends: CableEnd[] = [];
    for (const edge of state.edges) {
      const mine = edge.source === deviceId ? 'source' : edge.target === deviceId ? 'target' : null;
      if (!mine) continue;
      const kind = typeof edge.data?.connection_type === 'string' ? edge.data.connection_type : 'ethernet';
      if (kind === 'wireless' || kind === 'vpn') continue;
      const handle = mine === 'source' ? edge.sourceHandle : edge.targetHandle;
      const peerId = mine === 'source' ? edge.target : edge.source;
      const peer = state.hardwareNodes.find(node => node.id === peerId);
      if (!handle || !peer) continue;
      const peerRack = peer.parent_id ? state.hardwareNodes.find(node => node.id === peer.parent_id) : undefined;
      ends.push({
        handle,
        peerId,
        peerName: peer.name,
        peerType: peer.type,
        peerHandle: (mine === 'source' ? edge.targetHandle : edge.sourceHandle) ?? null,
        peerRackId: peerRack?.id ?? null,
        peerAt: peerRack ? { x: peerRack.x, y: peerRack.y } : { x: peer.x, y: peer.y },
        power: kind === 'power',
      });
    }
    const key = JSON.stringify(ends);
    if (key !== lastKey) {
      lastKey = key;
      last = ends;
    }
    return last;
  };
}

type Device = Extract<ElevationThing, { kind: 'device' }>;

export interface CableDrawing {
  routes: Array<{ key: string; handle: string; power: boolean; points: Point[]; peerRect: Rect | null }>;
  labels: Array<{ side: RackSide; face: RackFace; y: number; text: string; handles: string[] }>;
}

/** Names in a grouped label before "+N". */
const LABEL_NAMES = 2;
/** Half the height of a label, in rack px at 100%. */
const LABEL_HALF_PX = 9;

/**
 * The routes and the grouped labels of the selected device's cables, in
 * rack-card px. `rack` is where the rack stands on the canvas (which side a
 * cable leaves on depends on where its other end is).
 */
export function cableDrawing(
  spec: RackSpec,
  faces: readonly RackFace[],
  rack: Pick<HardwareNode, 'id' | 'x' | 'y'>,
  devices: readonly HardwareNode[],
  device: Device,
  cables: readonly CableEnd[],
): CableDrawing {
  const strips: StripRows[] = [];
  const mounts = new Map<string, Mount & { slot: number }>();
  for (const node of devices) {
    const mount = mountOf(node.type, node.details);
    if (mount.slot === null) continue;
    mounts.set(node.id, { ...mount, slot: mount.slot });
    if (mount.side) strips.push({ face: mount.face, side: mount.side, slot: mount.slot, units: mount.units });
  }
  const here = { x: 0, y: 0, spec, faces, strips };
  const onCanvas = { ...here, x: rack.x, y: rack.y };
  const endOf = (node: HardwareNode, handle: string): MountedEnd | null => {
    const mount = mounts.get(node.id);
    if (!mount) return null;
    const geometry = panelGeometry(node.type, node.details, spec.width);
    const own = geometry.handles.find(entry => entry.id === handle);
    const rect = device.node.id === node.id ? device.rect : null;
    const at = rect ?? mountRect(spec, faces, mount);
    if (!own || !at) return null;
    return { rackId: rack.id, rack: here, mount, handle: { side: panelHandleSide(handle, mount), x: at.x + own.x, y: at.y + own.y } };
  };

  const routes: CableDrawing['routes'] = [];
  const leaving = new Map<RackSide, Array<{ y: number; name: string; handle: string }>>();
  cables.forEach((cable, i) => {
    const own = endOf(device.node, cable.handle);
    if (!own) return;
    const key = `${cable.handle}-${cable.peerId}-${i}`;
    const peer = cable.peerRackId === rack.id ? devices.find(node => node.id === cable.peerId) : undefined;
    const far = peer && cable.peerHandle ? endOf(peer, cable.peerHandle) : null;
    if (peer && far) {
      const route = rackCableRoute(own, far);
      if (route.inside) {
        const mount = mounts.get(peer.id)!;
        routes.push({ key, handle: cable.handle, power: cable.power, points: route.points, peerRect: mountRect(spec, faces, mount) });
        return;
      }
    }
    const side = sideTowards(onCanvas, cable.peerAt);
    const leg = exitLeg(own, side);
    routes.push({ key, handle: cable.handle, power: cable.power, points: leg.points, peerRect: null });
    const list = leaving.get(side) ?? [];
    list.push({ y: leg.exit.y, name: cable.peerName, handle: cable.handle });
    leaving.set(side, list);
  });

  // One label per side, at the middle of where its cables leave, moved off the selected device's name.
  const labels: CableDrawing['labels'] = [];
  const top = device.rect.y - LABEL_HALF_PX;
  const bottom = device.rect.y + device.rect.height + LABEL_HALF_PX;
  for (const [side, list] of leaving) {
    const ys = list.map(entry => entry.y).sort((a, b) => a - b);
    let y = ys[Math.floor(ys.length / 2)];
    if (y > top && y < bottom) y = top - LABEL_HALF_PX >= RACK_BODY_TOP ? top - LABEL_HALF_PX : bottom + LABEL_HALF_PX;
    const names = [...new Set(list.map(entry => entry.name))];
    const shown = names.slice(0, LABEL_NAMES).join(', ') + (names.length > LABEL_NAMES ? `, +${names.length - LABEL_NAMES}` : '');
    const text = list.length === 1 ? `→ ${shown}` : `${list.length} cables → ${shown}`;
    labels.push({ side, face: device.mount.face, y, text, handles: list.map(entry => entry.handle) });
  }
  return { routes, labels };
}
