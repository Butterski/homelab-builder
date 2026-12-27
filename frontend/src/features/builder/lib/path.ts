import type { Edge } from '@xyflow/react';
import type { HardwareNode } from '../../../types';
import { computeSites, siteByNode } from './sites';
import { wanDevices } from './wan';

export type PathLink = { mbps: number | null; label: string; kind: 'cable' | 'wifi' | 'vpn' | 'line' };
/** `link` is the link into this hop; the first hop has none. */
export type PathHop = { nodeId: string; name: string; link?: PathLink };
/** `bottleneck` is the index of the hop whose link is the slowest known one. */
export type PathResult = { hops: PathHop[]; bottleneck: number | null };

/** Typical real throughput of a wireless standard, in Mbps. */
const WIFI_MBPS: Record<string, number> = {
  'Wi-Fi 4': 100,
  'Wi-Fi 5': 400,
  'Wi-Fi 6': 700,
  'Wi-Fi 6E': 900,
  'Wi-Fi 7': 1500,
  '4G LTE': 50,
  '5G': 300,
};

const connectionType = (edge: Edge) => (edge.data?.connection_type as string | undefined) ?? 'ethernet';

const readMbps = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null);

/** The speed of one link, crossed from `from` to `to`. */
export function linkSpeed(
  edge: Edge,
  from: HardwareNode,
  to: HardwareNode,
  all: { nodes: HardwareNode[]; edges: Edge[] },
): PathLink {
  const type = connectionType(edge);
  if (type === 'wireless') {
    const standard = (edge.data?.wireless_standard as string | undefined) || 'Wi-Fi 6';
    const mbps = WIFI_MBPS[standard] ?? null;
    return { mbps, kind: 'wifi', label: mbps === null ? standard : `${standard}, about ${mbps} Mbps` };
  }
  if (type === 'vpn') {
    const sites = siteByNode(computeSites(all.nodes, all.edges));
    const wan = wanDevices(all.nodes, all.edges);
    const lineOf = (node: HardwareNode) => {
      const site = sites.get(node.id);
      return site ? wan.find(device => site.nodeIds.includes(device.id)) : undefined;
    };
    const up = readMbps(lineOf(from)?.details?.uplink_up_mbps);
    const down = readMbps(lineOf(to)?.details?.uplink_down_mbps);
    const mbps = up === null || down === null ? null : Math.min(up, down);
    return { mbps, kind: 'vpn', label: mbps === null ? 'VPN' : `VPN, about ${mbps} Mbps` };
  }
  if (from.type === 'internet' || to.type === 'internet') {
    const towardsInternet = to.type === 'internet';
    const device = towardsInternet ? from : to;
    const mbps = readMbps(towardsInternet ? device.details?.uplink_up_mbps : device.details?.uplink_down_mbps);
    const way = towardsInternet ? 'upload' : 'download';
    return { mbps, kind: 'line', label: mbps === null ? `Line ${way}` : `${mbps} Mbps ${way}` };
  }
  const speed = typeof edge.data?.speed === 'string' ? edge.data.speed : '';
  const match = /^(\d+(?:\.\d+)?)\s*(MbE|GbE)/.exec(speed);
  if (!match) return { mbps: null, kind: 'cable', label: speed || 'Cable' };
  const mbps = Number(match[1]) * (match[2] === 'GbE' ? 1000 : 1);
  return { mbps, kind: 'cable', label: speed };
}

/** The shortest path by hop count over cables, Wi-Fi and VPN links; null when there is none. */
export function findPath(nodes: HardwareNode[], edges: Edge[], fromId: string, toId: string): PathResult | null {
  const byId = new Map(nodes.map(node => [node.id, node]));
  if (!byId.has(fromId) || !byId.has(toId)) return null;
  const adjacent = new Map<string, Array<{ edge: Edge; next: string }>>();
  for (const edge of edges) {
    const type = connectionType(edge);
    if (type !== 'ethernet' && type !== 'wireless' && type !== 'vpn') continue;
    if (!byId.has(edge.source) || !byId.has(edge.target)) continue;
    adjacent.set(edge.source, [...(adjacent.get(edge.source) ?? []), { edge, next: edge.target }]);
    adjacent.set(edge.target, [...(adjacent.get(edge.target) ?? []), { edge, next: edge.source }]);
  }

  const cameFrom = new Map<string, { prev: string; edge: Edge } | null>([[fromId, null]]);
  const queue = [fromId];
  while (queue.length > 0 && !cameFrom.has(toId)) {
    const id = queue.shift()!;
    for (const { edge, next } of adjacent.get(id) ?? []) {
      if (cameFrom.has(next)) continue;
      cameFrom.set(next, { prev: id, edge });
      queue.push(next);
    }
  }
  if (!cameFrom.has(toId)) return null;

  const all = { nodes, edges };
  const hops: PathHop[] = [];
  for (let id: string | undefined = toId; id !== undefined; ) {
    const node = byId.get(id)!;
    const step = cameFrom.get(id);
    hops.unshift({
      nodeId: id,
      name: node.name,
      link: step ? linkSpeed(step.edge, byId.get(step.prev)!, node, all) : undefined,
    });
    id = step?.prev;
  }

  let bottleneck: number | null = null;
  hops.forEach((hop, index) => {
    const mbps = hop.link?.mbps;
    if (mbps == null) return;
    if (bottleneck === null || mbps < hops[bottleneck].link!.mbps!) bottleneck = index;
  });
  return { hops, bottleneck };
}
