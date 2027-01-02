import { useCallback, useSyncExternalStore } from 'react';
import { useReactFlowStoreApi, type NodesStore, type ViewportStore } from '@xyflow/react';

/**
 * A value worked out from the cards and the view together. React Flow keeps
 * the two in stores of their own, and its hooks listen to one of them.
 * `select` runs on every change of either, so it has to be cheap and return a
 * plain value (pitfalls 37 and 42).
 */
export function useCardsAndView<T extends string | number | boolean | null | undefined>(
  select: (cards: NodesStore, view: ViewportStore) => T,
): T {
  const { nodesStore, viewportStore } = useReactFlowStoreApi();
  const subscribe = useCallback(
    (onChange: () => void) => {
      const stops = [nodesStore.subscribe(onChange), viewportStore.subscribe(onChange)];
      return () => stops.forEach(stop => stop());
    },
    [nodesStore, viewportStore],
  );
  return useSyncExternalStore(subscribe, () => select(nodesStore.getState(), viewportStore.getState()));
}
