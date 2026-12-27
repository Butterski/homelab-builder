import type { HardwareNode } from '../../../types';
import { DEFAULT_DEVICE_U, RACK_HEADER_PX, RACK_U_HEIGHT_PX } from '../components/rack-node-constants';
import { heatBtuPerHour, nodePowerWatts } from './power-totals';

/** What a rack card shows of the devices in it. */
export type RackFill = { usedU: number; heatBtu: number };

/**
 * The units in use and the heat of each rack, by rack id, in one pass over the
 * devices. The canvas hands each rack card its own, so the builder, a shared
 * link and the gallery show the same, and no rack card scans the build.
 */
export function rackFills(nodes: readonly HardwareNode[]): Map<string, RackFill> {
  const units = new Map<string, number>();
  const watts = new Map<string, number>();
  for (const node of nodes) {
    if (!node.parent_id) continue;
    units.set(node.parent_id, (units.get(node.parent_id) ?? 0) + rackUnitsOf(node));
    watts.set(node.parent_id, (watts.get(node.parent_id) ?? 0) + nodePowerWatts(node));
  }
  const fills = new Map<string, RackFill>();
  for (const [rackId, used] of units) {
    fills.set(rackId, { usedU: used, heatBtu: heatBtuPerHour(watts.get(rackId) ?? 0) });
  }
  return fills;
}

/** The units a device takes in a rack: its own setting, else the default of its type. */
export function rackUnitsOf(node: Pick<HardwareNode, 'type' | 'details'>): number {
  return Number(node.details?.rack_units) || DEFAULT_DEVICE_U[node.type] || 1;
}

/**
 * The slot nearest to `wanted` where a device of `units` fits in the rack
 * without covering another device; `wanted` itself when the rack has no such
 * room. `movingId` is the device being placed, which does not block itself.
 */
export function freeRackSlot(
  nodes: readonly HardwareNode[],
  rack: Pick<HardwareNode, 'id' | 'details'>,
  movingId: string | null,
  wanted: number,
  units: number,
): number {
  const size = Number(rack.details?.rack_size) || 24;
  const taken: Array<[number, number]> = [];
  for (const node of nodes) {
    if (node.parent_id !== rack.id || node.id === movingId) continue;
    // A device placed without a slot (by a plan or the assistant) sits where its position says.
    const stored = Number(node.details?.rack_position);
    const start = Number.isFinite(stored) ? stored : Math.round(((node.y ?? 0) - RACK_HEADER_PX) / RACK_U_HEIGHT_PX);
    taken.push([start, start + rackUnitsOf(node)]);
  }
  const fits = (slot: number) =>
    slot >= 0 && slot + units <= size && taken.every(([start, end]) => slot + units <= start || slot >= end);
  for (let distance = 0; distance < size; distance++) {
    if (fits(wanted + distance)) return wanted + distance;
    if (fits(wanted - distance)) return wanted - distance;
  }
  return wanted;
}
