import { placeLink } from '../layout/metrics';
import { buildForest } from '../layout/structure';
import type { LayoutGraph } from '../layout/types';
import { buildUnits } from '../layout/units';
import type { CableEnd } from './around';
import type { Box } from './box-grid';
import { cutsOf } from './drawing';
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

/** The cards and cables of a graph where they stand, before React Flow has drawn any of them. */
export function routableCanvas(graph: LayoutGraph): RoutableCanvas {
  const units = buildUnits(graph);
  const { tree } = buildForest(units);
  const at = new Map(units.order.map(id => [id, { x: units.units.get(id)!.x, y: units.units.get(id)!.y }]));
  const legged: Array<CableWithLegs & RouterCable & { id: string }> = units.links.map(link => {
    const { from, to } = placeLink(link, at);
    const end = (placed: typeof from, unit: string): CableEnd => ({ ...placed.point, side: placed.side, box: unit, width: PORT_WIDTH });
    const ports = [`${link.from.node}:${link.from.handle}`, `${link.to.node}:${link.to.handle}`] as const;
    return {
      id: link.id,
      key: cableKey(ports),
      ports,
      a: end(from, link.from.unit),
      b: end(to, link.to.unit),
      from: from.leg,
      to: to.leg.toReversed(),
    };
  });
  spreadExits(legged);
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
 * How often network cables in lanes cross in an arranged graph. Power cables
 * run under all of them, and no cable runs over a card.
 */
export function laneCrossings(graph: LayoutGraph): number {
  const { cables, boxes } = routableCanvas(graph);
  const routes = new CableRouter().route(cables, boxes);
  const laid = cables
    .filter(({ ports }) => !ports.some(port => port.includes(':pwr-')))
    .map(({ key, ports }) => ({ key, ports, points: routes.get(key) ?? [], width: 0, low: false }));
  return [...cutsOf(laid).values()].reduce((sum, cuts) => sum + cuts.length, 0);
}
