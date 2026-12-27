import type { HardwareNode } from '../../../types';
import { isSecondaryHandle } from './interface-handles';

type LoopEdge = {
  source: string;
  target: string;
  sourceHandle?: string | null;
  targetHandle?: string | null;
  data?: { connection_type?: string } | Record<string, unknown>;
};

/**
 * Whether the network cables among `nodes` close a loop. Power cables carry no
 * network, a host's extra NIC or BMC port does not forward, and the Internet
 * node joins separate lines or sites: none of them closes a loop.
 */
export function networkHasLoop(nodes: readonly HardwareNode[], edges: readonly LoopEdge[]): boolean {
  const parent = new Map<string, string>();
  for (const node of nodes) {
    if (node.type !== 'internet') parent.set(node.id, node.id);
  }
  const find = (id: string): string => {
    let root = id;
    while (parent.get(root) !== root) root = parent.get(root)!;
    parent.set(id, root);
    return root;
  };
  for (const edge of edges) {
    if (!parent.has(edge.source) || !parent.has(edge.target)) continue;
    if ((edge.data as { connection_type?: string } | undefined)?.connection_type === 'power') continue;
    if (isSecondaryHandle(edge.sourceHandle) || isSecondaryHandle(edge.targetHandle)) continue;
    const a = find(edge.source);
    const b = find(edge.target);
    if (a === b) return true;
    parent.set(b, a);
  }
  return false;
}
