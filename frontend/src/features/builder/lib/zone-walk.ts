import { isSecondaryHandle } from './interface-handles';

type WalkEdge = { source: string; target: string; sourceHandle?: string | null; targetHandle?: string | null };

/**
 * The devices a zone outline holds: a breadth-first walk from `starts`. `enter`
 * refuses a device (it is not in the zone); `expand` stops the walk at one that is.
 * A host does not forward between its interfaces: the walk never leaves a device
 * through a secondary interface (nic-N, bmc), and a device entered on one is a leaf.
 */
export function walkZone(
  starts: readonly string[],
  edgesOf: (id: string) => readonly WalkEdge[],
  enter: (id: string) => boolean,
  expand: (id: string) => boolean,
): Set<string> {
  const handleAt = (edge: WalkEdge, id: string) => (edge.source === id ? edge.sourceHandle : edge.targetHandle);
  const visited = new Set<string>();
  const leaf = new Set<string>();
  const queue = [...starts];
  while (queue.length > 0) {
    const id = queue.shift()!;
    if (visited.has(id) || !enter(id)) continue;
    visited.add(id);
    if (leaf.has(id) || !expand(id)) continue;
    for (const edge of edgesOf(id)) {
      if (isSecondaryHandle(handleAt(edge, id))) continue;
      const nextId = edge.source === id ? edge.target : edge.source;
      if (visited.has(nextId)) continue;
      if (isSecondaryHandle(handleAt(edge, nextId))) leaf.add(nextId);
      queue.push(nextId);
    }
  }
  return visited;
}
