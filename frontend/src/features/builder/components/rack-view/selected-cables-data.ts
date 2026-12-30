import type { Edge } from '@xyflow/react';
import type { HardwareNode } from '../../../../types';

// The cables of the device selected in the rack view, read from the store
// when the cables or devices change, never on a drag frame.

/** One cable of the selected device, as its own handle and the other end. */
export interface CableEnd {
  handle: string;
  peerId: string;
  peerName: string;
  peerType: string;
  peerHandle: string | null;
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
      ends.push({
        handle,
        peerId,
        peerName: peer.name,
        peerType: peer.type,
        peerHandle: (mine === 'source' ? edge.targetHandle : edge.sourceHandle) ?? null,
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
