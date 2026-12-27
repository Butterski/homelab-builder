import type { Edge } from '@xyflow/react';
import type { HardwareNode } from '../../../types';
import type { BuildSettings } from '../api/builds';
import { isPowerHandle } from './power-ports';

export const isPowerCable = (edge: Pick<Edge, 'sourceHandle' | 'targetHandle'>) =>
  isPowerHandle(edge.sourceHandle) || isPowerHandle(edge.targetHandle);

// One hidden copy per power cable, so an unchanged cable keeps its identity.
const hiddenCopies = new WeakMap<Edge, Edge>();

/** The edges React Flow gets in simple mode: power cables stay in the build but are not drawn. */
export function withPowerCablesHidden(edges: Edge[]): Edge[] {
  if (!edges.some(isPowerCable)) return edges;
  return edges.map(edge => {
    if (!isPowerCable(edge)) return edge;
    let copy = hiddenCopies.get(edge);
    if (!copy) {
      copy = { ...edge, hidden: true };
      hiddenCopies.set(edge, copy);
    }
    return copy;
  });
}

const hasEntries = (value: unknown) =>
  Array.isArray(value)
    ? value.length > 0
    : !!value && typeof value === 'object' && Object.keys(value).length > 0;

/** Whether the build uses something simple mode hides. */
export function usesHiddenFeatures(
  nodes: HardwareNode[],
  edges: Edge[],
  settings: BuildSettings,
): boolean {
  if (settings.traffic || settings.backups || settings.ipv6?.enabled) return true;
  if (edges.some(isPowerCable)) return true;
  return nodes.some(node => {
    const d = node.details;
    return (
      !!d &&
      (hasEntries(d.port_config) ||
        hasEntries(d.host_ifaces) ||
        hasEntries(d.bonds) ||
        hasEntries(d.storage_pools))
    );
  });
}
