import type { Edge } from '@xyflow/react';
import { lineLabel } from './wan';
import { bondLabel } from './host-interfaces';

/**
 * What a cable's badge says beyond the cable itself: the provider's line on a
 * cable to the Internet node, the bond on a member of a host's bond. The
 * member cables of one bond share one badge: `bondShown` is false on all but
 * the first of them, in cable order, which then show their badge only while
 * the pointer is on them.
 */
export type CableBadge = { line?: string; bond?: string; bondShown?: boolean };

/** The key cables carry their badge under in the data React Flow draws them with. Never saved. */
export const CABLE_BADGE_KEY = 'drawnBadge';

type BadgeEnd = { id: string; type?: string; details?: unknown };

/**
 * The badges of the cables that have one, by cable id. One pass over the
 * cables per change of the graph, so no cable reads the whole graph on every
 * frame of a drag (pitfall 42).
 */
export function cableBadges(nodes: readonly BadgeEnd[], edges: readonly Edge[]): Map<string, CableBadge> {
  const byId = new Map<string, BadgeEnd>();
  for (const node of nodes) byId.set(node.id, node);
  const badges = new Map<string, CableBadge>();
  const bondsSeen = new Set<string>();
  for (const edge of edges) {
    if (edge.data?.connection_type === 'power') continue;
    const from = byId.get(edge.source);
    const to = byId.get(edge.target);
    if (!from || !to) continue;
    const badge: CableBadge = {};
    if (from.type === 'internet' || to.type === 'internet') {
      badge.line = lineLabel(from as Parameters<typeof lineLabel>[0], to as Parameters<typeof lineLabel>[0]);
    }
    const bond = bondLabel(from, edge.sourceHandle, to, edge.targetHandle);
    if (bond) {
      // A bond is named once per host: "bond0" of two hosts are two bonds.
      const host = bondLabel(from, edge.sourceHandle, undefined, undefined) ? from.id : to.id;
      const key = `${host}\u0000${bond}`;
      badge.bond = bond;
      badge.bondShown = !bondsSeen.has(key);
      bondsSeen.add(key);
    }
    if (badge.line || badge.bond) badges.set(edge.id, badge);
  }
  return badges;
}

const drawnEdges = new WeakMap<Edge, { badge: CableBadge; edge: Edge }>();

/**
 * The cables with their badges in their data. A cable whose badge did not
 * change gets the object it got before, so it does not render again.
 */
export function withCableBadges(edges: Edge[], badges: ReadonlyMap<string, CableBadge>): Edge[] {
  if (badges.size === 0) return edges;
  return edges.map(edge => {
    const badge = badges.get(edge.id);
    if (!badge) return edge;
    const drawn = drawnEdges.get(edge);
    if (
      drawn &&
      drawn.badge.line === badge.line &&
      drawn.badge.bond === badge.bond &&
      drawn.badge.bondShown === badge.bondShown
    ) {
      return drawn.edge;
    }
    const next = { ...edge, data: { ...edge.data, [CABLE_BADGE_KEY]: badge } };
    drawnEdges.set(edge, { badge, edge: next });
    return next;
  });
}
