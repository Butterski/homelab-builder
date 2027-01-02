import { bundleWidth, EXIT_PITCH, PITCH, STUB } from '../cables/distances';
import { TAG_MAX_PX, tagLength } from '../cables/tags';
import type { CableMode } from './types';
import type { Link, LinkEnd, UnitGraph } from './units';

/** Room the cables of a hub need, by how they are drawn. */
export interface CableRoom {
  /** Between the bottom of a unit and what hangs from it. */
  under: (unit: string) => number;
  /** The same, when so many of its cables run the same way. */
  oneWay: (unit: string, cables: number) => number;
  /** From where cables leave the side of a rack down to the cards beside it, for so many cables. */
  beside: (cables: number) => number;
  /** How far from the height they share the outermost of so many cables leaves the side of a rack. */
  spread: (cables: number) => number;
}

/** Just enough for one cable to leave a rack and bend down into a card. */
const SIDE_DROP = 44;
/** Free space around the lanes of a hub: the stubs, and the word a cable has beside its port. */
const LANES_MARGIN = 2 * STUB + 28;
/** Free space between the tags of two ports that face each other. */
const TAG_GAP = 24;

const DIRECT: CableRoom = { under: () => 0, oneWay: () => 0, beside: () => SIDE_DROP, spread: () => 0 };

/** The unit a cable comes out of, when it does so at a port along the bottom of a card. */
const hubOf = (link: Link): LinkEnd | null => {
  const end = link.from.out ? link.from : link.to.out ? link.to : null;
  return end && !end.rack ? end : null;
};

export function roomFor(graph: UnitGraph, mode: CableMode): CableRoom {
  if (mode === 'direct') return DIRECT;
  const links = new Map<string, Link[]>();
  for (const link of graph.links) {
    const hub = hubOf(link);
    if (!hub) continue;
    const own = links.get(hub.unit);
    if (own) own.push(link);
    else links.set(hub.unit, [link]);
  }
  if (mode === 'tags') {
    const tagFor = ({ node, handle }: LinkEnd) => tagLength(graph.devices.get(node) ?? { name: '', type: 'pc' }, handle);
    return {
      ...DIRECT,
      under: unit =>
        Math.max(
          0,
          ...(links.get(unit) ?? []).map(
            ({ from, to }) => tagFor(from) + tagFor(to) + TAG_GAP,
          ),
        ),
      beside: () => SIDE_DROP + TAG_MAX_PX,
    };
  }
  if (mode === 'bundles') {
    // All of its cables may turn up in one bundle, and one more cable beside it.
    const room = (cables: number) => LANES_MARGIN + bundleWidth(cables) + PITCH;
    return {
      under: unit => room(links.get(unit)?.length ?? 0),
      oneWay: unit => room(links.get(unit)?.length ?? 0),
      beside: cables => SIDE_DROP + bundleWidth(cables) / 2,
      spread: cables => bundleWidth(cables) / 2,
    };
  }
  const reachedBy = (unit: string) => new Set((links.get(unit) ?? []).map(({ from, to }) => (from.unit === unit ? to.unit : from.unit))).size;
  // Cables that do not lead to a device of their own (a second NIC, a
  // management port) all go the same way at worst.
  const oneWay = (unit: string, cables: number) =>
    LANES_MARGIN + (cables + (links.get(unit)?.length ?? 0) - reachedBy(unit)) * PITCH;
  return {
    // A hub stands over the middle of its devices, so half of its cables go each way.
    under: unit => oneWay(unit, Math.ceil(reachedBy(unit) / 2)),
    oneWay,
    beside: cables => Math.max(SIDE_DROP, STUB * 2 + 8 + (cables * EXIT_PITCH) / 2),
    spread: cables => (cables * EXIT_PITCH) / 2,
  };
}
