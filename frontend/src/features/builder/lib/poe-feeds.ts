import type { Edge } from '@xyflow/react';
import type { HardwareNode, PoEClass } from '../../../types';
import { readPortConfig } from './port-config';
import { POWER_IN_PREFIX, carriesPoE, powerHandleIndex } from './power-ports';

// Which port feeds each PoE-powered device. Mirrors PoEBudgetW, PoEClass and
// PoEFeeds in backend/internal/wiring/poe.go.

const PSE_TYPES: Record<string, true> = { router: true, firewall: true, switch: true };

const connectionType = (edge: Edge) => (edge.data?.connection_type as string | undefined) ?? 'ethernet';

/** A cable that carries power, not data. */
export const isPowerEdge = (edge: Edge) =>
  connectionType(edge) === 'power' ||
  powerHandleIndex(edge.targetHandle, POWER_IN_PREFIX) >= 0 ||
  powerHandleIndex(edge.sourceHandle, POWER_IN_PREFIX) >= 0;

/** details.poe_budget_w in watts; a string such as "400W" is read without its W. 0 when unset or invalid. */
export function poeBudgetW(details: unknown): number {
  const raw = (details as Record<string, unknown> | undefined)?.poe_budget_w;
  const value = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw.trim().toUpperCase().replace(/W$/, '')) : 0;
  return Number.isFinite(value) && value > 0 ? value : 0;
}

/** The PoE class a port supplies: "off" for target-0, any handle but ethN and devices without a budget. */
export function poeClass(node: Pick<HardwareNode, 'type' | 'details'>, handle: string | null | undefined): PoEClass {
  if (!PSE_TYPES[node.type] || !handle || !/^eth(0|[1-9]\d*)$/.test(handle) || poeBudgetW(node.details) <= 0) {
    return 'off';
  }
  return readPortConfig(node.details)[handle]?.poe ?? 'at';
}

/**
 * The PSE feeding each PoE-powered device, by device id: the far end of its
 * first data cable (edge order) that ends on a PSE port with a class other
 * than off. A device with no such cable is absent.
 */
export function poeFeeds(nodes: readonly HardwareNode[], edges: readonly Edge[]): Map<string, string> {
  const byId = new Map(nodes.map(node => [node.id, node]));
  const feeds = new Map<string, string>();
  for (const edge of edges) {
    const source = byId.get(edge.source);
    const target = byId.get(edge.target);
    if (!source || !target || isPowerEdge(edge)) continue;
    if (!carriesPoE(connectionType(edge), source.type, target.type)) continue;
    const ends = [
      [source, target, edge.targetHandle],
      [target, source, edge.sourceHandle],
    ] as const;
    for (const [device, peer, handle] of ends) {
      if (device.details?.poe_powered !== true || feeds.has(device.id)) continue;
      if (poeClass(peer, handle) !== 'off') feeds.set(device.id, peer.id);
    }
  }
  return feeds;
}
