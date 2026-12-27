import type { Edge } from '@xyflow/react';
import type { HardwareNode, HardwareType } from '../../../types';

// Mirror of sitesOf in backend/internal/services/sites.go: keep both in step.

export type Site = { id: string; name: string; anchorId: string; nodeIds: string[] };

const GATEWAY_TYPES: Partial<Record<HardwareType, true>> = {
  router: true,
  firewall: true,
  modem: true,
  vps: true,
  server_v2: true,
};

const byName = (a: HardwareNode, b: HardwareNode) =>
  a.name < b.name ? -1 : a.name > b.name ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;

/**
 * The sites of a build: drop the Internet node and every VPN and power link; each
 * connected group that holds a router, firewall, modem, VPS or server is a site.
 * Its anchor is the device cabled to the Internet node, else its first router by
 * name, else its first gateway by name. Sites come in order of anchor name.
 */
export function computeSites(nodes: readonly HardwareNode[], edges: readonly Edge[]): Site[] {
  const byId = new Map(nodes.map(node => [node.id, node]));
  const internetIds = new Set(nodes.filter(node => node.type === 'internet').map(node => node.id));
  const onInternet = new Set<string>();
  const adjacent = new Map<string, string[]>();
  for (const edge of edges) {
    const kind = edge.data?.connection_type;
    if (kind === 'vpn' || kind === 'power') continue;
    if (!byId.has(edge.source) || !byId.has(edge.target)) continue;
    if (internetIds.has(edge.source) || internetIds.has(edge.target)) {
      if (!internetIds.has(edge.source)) onInternet.add(edge.source);
      if (!internetIds.has(edge.target)) onInternet.add(edge.target);
      continue;
    }
    adjacent.set(edge.source, [...(adjacent.get(edge.source) ?? []), edge.target]);
    adjacent.set(edge.target, [...(adjacent.get(edge.target) ?? []), edge.source]);
  }

  const seen = new Set<string>();
  const found: Array<{ anchor: HardwareNode; nodeIds: string[] }> = [];
  for (const node of nodes) {
    if (seen.has(node.id) || internetIds.has(node.id)) continue;
    const members: HardwareNode[] = [];
    const queue = [node.id];
    seen.add(node.id);
    while (queue.length > 0) {
      const id = queue.shift()!;
      members.push(byId.get(id)!);
      for (const next of adjacent.get(id) ?? []) {
        if (seen.has(next)) continue;
        seen.add(next);
        queue.push(next);
      }
    }
    const gateways = members.filter(member => GATEWAY_TYPES[member.type]).sort(byName);
    if (gateways.length === 0) continue;
    const anchor =
      [...members].sort(byName).find(member => onInternet.has(member.id)) ??
      gateways.find(member => member.type === 'router') ??
      gateways[0];
    found.push({ anchor, nodeIds: members.map(member => member.id).sort() });
  }

  found.sort((a, b) => byName(a.anchor, b.anchor));
  return found.map(({ anchor, nodeIds }, index) => {
    const named = typeof anchor.details?.site_name === 'string' ? anchor.details.site_name.trim() : '';
    return { id: anchor.id, anchorId: anchor.id, name: named || `Site ${index + 1}`, nodeIds };
  });
}

/** The site of each node id. */
export function siteByNode(sites: readonly Site[]): Map<string, Site> {
  const map = new Map<string, Site>();
  for (const site of sites) for (const id of site.nodeIds) map.set(id, site);
  return map;
}
