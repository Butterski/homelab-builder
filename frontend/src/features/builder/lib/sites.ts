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
 * A rack and what is in it stand in one place, so they are connected whether they
 * are cabled or not. Its anchor is the device cabled to the Internet node, else its
 * first router by name, else its first gateway by name. Sites come in order of
 * anchor name.
 */
export function computeSites(nodes: readonly HardwareNode[], edges: readonly Edge[]): Site[] {
  const byId = new Map<string, HardwareNode>();
  const internetIds = new Set<string>();
  for (const node of nodes) {
    byId.set(node.id, node);
    if (node.type === 'internet') internetIds.add(node.id);
  }
  const onInternet = new Set<string>();
  const adjacent = new Map<string, string[]>();
  const link = (from: string, to: string) => {
    const list = adjacent.get(from);
    if (list) list.push(to);
    else adjacent.set(from, [to]);
  };
  for (const edge of edges) {
    const kind = edge.data?.connection_type;
    if (kind === 'vpn' || kind === 'power') continue;
    if (!byId.has(edge.source) || !byId.has(edge.target)) continue;
    if (internetIds.has(edge.source) || internetIds.has(edge.target)) {
      if (!internetIds.has(edge.source)) onInternet.add(edge.source);
      if (!internetIds.has(edge.target)) onInternet.add(edge.target);
      continue;
    }
    link(edge.source, edge.target);
    link(edge.target, edge.source);
  }
  for (const node of nodes) {
    const rack = node.parent_id;
    if (!rack || !byId.has(rack) || internetIds.has(rack) || internetIds.has(node.id)) continue;
    link(node.id, rack);
    link(rack, node.id);
  }

  // The first of a group by name, in one pass instead of a sort.
  const first = (best: HardwareNode | undefined, next: HardwareNode) =>
    !best || byName(next, best) < 0 ? next : best;
  const seen = new Set<string>();
  const found: Array<{ anchor: HardwareNode; nodeIds: string[] }> = [];
  for (const node of nodes) {
    if (seen.has(node.id) || internetIds.has(node.id)) continue;
    const queue = [node.id];
    seen.add(node.id);
    let linked: HardwareNode | undefined;
    let router: HardwareNode | undefined;
    let gateway: HardwareNode | undefined;
    // The queue is never shortened: it ends as the group's members.
    for (let head = 0; head < queue.length; head++) {
      const member = byId.get(queue[head])!;
      if (onInternet.has(member.id)) linked = first(linked, member);
      if (GATEWAY_TYPES[member.type]) {
        gateway = first(gateway, member);
        if (member.type === 'router') router = first(router, member);
      }
      for (const next of adjacent.get(member.id) ?? []) {
        if (seen.has(next)) continue;
        seen.add(next);
        queue.push(next);
      }
    }
    if (!gateway) continue;
    found.push({ anchor: linked ?? router ?? gateway, nodeIds: queue.sort() });
  }

  found.sort((a, b) => byName(a.anchor, b.anchor));
  return found.map(({ anchor, nodeIds }, index) => {
    const named = typeof anchor.details?.site_name === 'string' ? anchor.details.site_name.trim() : '';
    return { id: anchor.id, anchorId: anchor.id, name: named || `Site ${index + 1}`, nodeIds };
  });
}

const NO_SITES: Site[] = [];

/** What the outlines were worked out from, per array of cables: the devices' ids, types, names, racks and site names. */
const outlined = new WeakMap<readonly Edge[], { key: string; sites: Site[] }>();

/**
 * The sites the canvas outlines: none unless there are two or more. Positions do not
 * matter, so a moved device gives back the same array, and the walk is skipped
 * while fewer than two gateways could make two sites. Mounting a device in a rack
 * can join two sites with the same cables, so the rack is part of the key.
 */
export function sitesToOutline(nodes: readonly HardwareNode[], edges: readonly Edge[]): Site[] {
  let gateways = 0;
  for (const node of nodes) if (GATEWAY_TYPES[node.type]) gateways++;
  if (gateways < 2) return NO_SITES;
  let key = '';
  for (const node of nodes) {
    const site = typeof node.details?.site_name === 'string' ? node.details.site_name : '';
    key += `${node.id}\u0000${node.type}\u0000${node.name}\u0000${site}\u0000${node.parent_id ?? ''}\u0001`;
  }
  const cached = outlined.get(edges);
  if (cached && cached.key === key) return cached.sites;
  const sites = computeSites(nodes, edges);
  const result = sites.length >= 2 ? sites : NO_SITES;
  outlined.set(edges, { key, sites: result });
  return result;
}

/** The site of each node id. */
export function siteByNode(sites: readonly Site[]): Map<string, Site> {
  const map = new Map<string, Site>();
  for (const site of sites) for (const id of site.nodeIds) map.set(id, site);
  return map;
}
