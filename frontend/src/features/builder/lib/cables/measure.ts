import { placeLink } from '../layout/metrics';
import { buildForest } from '../layout/structure';
import type { LayoutGraph, Medium } from '../layout/types';
import { buildUnits } from '../layout/units';
import type { CableEnd } from './around';
import type { Box } from './box-grid';
import { bundleIds, bundlesOf, byBundle } from './bundles';
import { cutsOf, type LaidCable } from './drawing';
import { spreadExits, type CableWithLegs } from './exits';
import { CableRouter, cableKey, type RouterCable } from './router';

/** Cards and cables as the router takes them. */
export interface RoutableCanvas {
  boxes: Box[];
  cables: RouterCable[];
  /** Keys of the cables the layout hangs its tree on: it keeps those from crossing. */
  tree: Set<string>;
}

/** Width of a port for a cable that is straightened. The graph of a layout does not know it. */
const PORT_WIDTH = 12;

const isPower = ({ ports }: Pick<RouterCable, 'ports'>) => ports.some(port => port.includes(':pwr-'));

/** The cards and cables of a graph where they stand, before React Flow has drawn any of them. */
export function routableCanvas(graph: LayoutGraph, mode: 'lanes' | 'bundles' = 'lanes'): RoutableCanvas {
  const units = buildUnits(graph);
  const { tree } = buildForest(units);
  const at = new Map(units.order.map(id => [id, { x: units.units.get(id)!.x, y: units.units.get(id)!.y }]));
  const legged: Array<CableWithLegs & RouterCable & { id: string; medium: Medium }> = units.links.map(link => {
    const { from, to } = placeLink(link, at);
    const end = (placed: typeof from, unit: string): CableEnd => ({ ...placed.point, side: placed.side, box: unit, width: PORT_WIDTH });
    const ports = [`${link.from.node}:${link.from.handle}`, `${link.to.node}:${link.to.handle}`] as const;
    return {
      id: link.id,
      medium: link.medium,
      key: cableKey(ports),
      ports,
      a: end(from, link.from.unit),
      b: end(to, link.to.unit),
      from: from.leg,
      to: to.leg.toReversed(),
    };
  });
  const ids = mode === 'bundles' ? bundleIds(legged, link => link.medium) : null;
  for (const link of legged) link.bundle = ids?.get(link.key);
  spreadExits(legged, undefined, legged.map(link => link.bundle));
  return {
    boxes: units.order.map(id => {
      const { width, height } = units.units.get(id)!;
      return { id, ...at.get(id)!, width, height };
    }),
    cables: legged,
    tree: new Set(legged.filter(link => tree.has(link.id)).map(link => link.key)),
  };
}

/**
 * How often network cables in lanes, or bundles of them, cross in an arranged
 * graph. Power cables run under all of them, and no cable runs over a card.
 */
export function laneCrossings(graph: LayoutGraph, mode: 'lanes' | 'bundles' = 'lanes'): number {
  const { cables, boxes } = routableCanvas(graph, mode);
  const routes = new CableRouter().route(cables, boxes);
  const ids = new Map(cables.flatMap(({ key, bundle }) => (bundle ? [[key, bundle] as const] : [])));
  const laid = cables
    .filter(cable => !isPower(cable))
    .map(({ key, ports }): LaidCable => ({ key, ports, points: routes.get(key) ?? [], width: 0, low: false }));
  const lines = [...byBundle(laid, ids, () => false).values()].flatMap(group => {
    if (group.length < 2) return group;
    const { solos, pieces } = bundlesOf(group);
    return [...solos.values(), ...pieces.values()].flat();
  });
  return [...cutsOf(lines).values()].reduce((sum, cuts) => sum + cuts.length, 0);
}
