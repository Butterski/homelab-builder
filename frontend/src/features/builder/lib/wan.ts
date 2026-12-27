import type { Edge } from '@xyflow/react';
import type { HardwareNode } from '../../../types';

// Mirror of wanLines in backend/internal/services/wan.go: keep both in step.

const byName = (a: HardwareNode, b: HardwareNode) =>
  a.name < b.name ? -1 : a.name > b.name ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;

/**
 * The devices that connect to the provider: with an Internet node, every node
 * cabled to it; without one, every modem; without a modem either, every router.
 * Sorted by name, then id.
 */
export function wanDevices(nodes: readonly HardwareNode[], edges: readonly Edge[]): HardwareNode[] {
  const internet = new Set(nodes.filter(node => node.type === 'internet').map(node => node.id));
  let lines: HardwareNode[];
  if (internet.size > 0) {
    const linked = new Set<string>();
    for (const edge of edges) {
      if (edge.data?.connection_type === 'power') continue;
      if (internet.has(edge.source) && !internet.has(edge.target)) linked.add(edge.target);
      if (internet.has(edge.target) && !internet.has(edge.source)) linked.add(edge.source);
    }
    lines = nodes.filter(node => linked.has(node.id));
  } else {
    lines = nodes.filter(node => node.type === 'modem');
    if (lines.length === 0) lines = nodes.filter(node => node.type === 'router');
  }
  return [...lines].sort(byName);
}

/**
 * Whether a node is one of wanDevices, read from React Flow's graph (its
 * nodeLookup and edges), where a card's hardware type is data.type. The
 * builder, the shared page and the gallery all draw through React Flow, so
 * cards need no builder store (pitfall 42). One pass, no copies: it runs on
 * every change of that graph.
 */
export function isWanDevice(
  nodeId: string,
  lookup: ReadonlyMap<string, { data: Record<string, unknown> }>,
  edges: readonly Edge[],
): boolean {
  const typeOf = (id: string) => lookup.get(id)?.data.type;
  const own = typeOf(nodeId);
  if (own === undefined || own === 'internet') return false;
  let hasInternet = false;
  let hasModem = false;
  for (const node of lookup.values()) {
    if (node.data.type === 'internet') hasInternet = true;
    else if (node.data.type === 'modem') hasModem = true;
  }
  if (hasInternet) {
    return edges.some(
      edge =>
        edge.data?.connection_type !== 'power' &&
        ((edge.source === nodeId && typeOf(edge.target) === 'internet') ||
          (edge.target === nodeId && typeOf(edge.source) === 'internet')),
    );
  }
  return hasModem ? own === 'modem' : own === 'router';
}

/** "<down>/<up> Mbps · <Kind>", "<down>/<up> Mbps" or "Internet line" for a cable to the Internet. */
export function lineLabel(...ends: ({ type?: string; details?: HardwareNode['details'] } | undefined)[]): string {
  const device = ends.find(end => end && end.type !== 'internet');
  const details = device?.details;
  const down = details?.uplink_down_mbps;
  const up = details?.uplink_up_mbps;
  if (!down && !up) return 'Internet line';
  const speed = `${down || '?'}/${up || '?'} Mbps`;
  const kind = details?.uplink_kind;
  return kind ? `${speed} · ${UPLINK_KIND_LABELS[kind] ?? kind}` : speed;
}

export const UPLINK_KIND_LABELS: Record<string, string> = {
  fiber: 'Fiber',
  cable: 'Cable',
  dsl: 'DSL',
  cellular: 'Cellular',
  satellite: 'Satellite',
  fixed_wireless: 'Fixed wireless',
  other: 'Other',
};
