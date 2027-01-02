import { useCallback } from 'react';
import { useReactFlowStoreApi, type Edge, type ReactFlowStoreApi } from '@xyflow/react';

/** Cards whose handles are to be measured again, per canvas, until the next frame. */
const pending = new WeakMap<ReactFlowStoreApi, { ids: Set<string>; scheduled: boolean }>();

/**
 * Like React Flow's `useUpdateNodeInternals`, but every card asked for in one
 * frame is measured in a single store update. React Flow's own hook makes one
 * update per card, and every update runs the selectors of all cards: a
 * thousand cards opening at once cost a million.
 */
export function useBatchedNodeInternals(): (ids: string | Iterable<string>) => void {
  const stores = useReactFlowStoreApi();
  return useCallback((ids: string | Iterable<string>) => scheduleNodeInternals(stores, ids), [stores]);
}

function scheduleNodeInternals(stores: ReactFlowStoreApi, ids: string | Iterable<string>) {
  let entry = pending.get(stores);
  if (!entry) {
    entry = { ids: new Set(), scheduled: false };
    pending.set(stores, entry);
  }
  if (typeof ids === 'string') entry.ids.add(ids);
  else for (const id of ids) entry.ids.add(id);
  if (entry.scheduled || entry.ids.size === 0) return;
  entry.scheduled = true;
  const batch = entry;
  requestAnimationFrame(() => {
    batch.scheduled = false;
    const wanted = new Set(batch.ids);
    batch.ids.clear();
    const { domNode, updateNodeInternals } = stores.optionsStore.getState();
    if (!domNode) return;
    const updates = new Map<string, { id: string; nodeElement: HTMLDivElement; force: boolean }>();
    for (const element of domNode.querySelectorAll<HTMLDivElement>('.react-flow__node')) {
      const id = element.getAttribute('data-id');
      if (id !== null && wanted.has(id)) updates.set(id, { id, nodeElement: element, force: true });
    }
    if (updates.size > 0) updateNodeInternals(updates, { triggerFitView: false });
  });
}

/** How many cables end at each card; worked out once per array of cables. */
const degrees = new WeakMap<Edge[], Map<string, number>>();

export function connectionCount(edges: Edge[], id: string): number {
  let counts = degrees.get(edges);
  if (!counts) {
    counts = new Map();
    for (const edge of edges) {
      counts.set(edge.source, (counts.get(edge.source) ?? 0) + 1);
      if (edge.target !== edge.source) counts.set(edge.target, (counts.get(edge.target) ?? 0) + 1);
    }
    degrees.set(edges, counts);
  }
  return counts.get(id) ?? 0;
}
