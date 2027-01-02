import { useCallback, type PointerEvent } from 'react';
import { useReactFlow, useReactFlowStoreApi } from '@xyflow/react';
import { MAX_BENDS, withRunMoved } from '../lib/cables/bends';
import { useCanvasCables, type DrawnCable } from '../lib/cables/canvas-cables';
import { simplifyRoute } from '../lib/layout/route';

/** The pointer moves this far, in screen pixels, before a press becomes a pull. */
const PULL_THRESHOLD = 4;

/**
 * Pulls a run of a cable sideways. The cable follows the pointer, and its
 * corners are handed over once the pointer is let go.
 */
export function useCableBending(): (event: PointerEvent, cable: DrawnCable, run: number) => void {
  const canvas = useCanvasCables();
  const { optionsStore } = useReactFlowStoreApi();
  const { getZoom } = useReactFlow();
  return useCallback(
    (event, cable, run) => {
      const { onBend } = canvas;
      // The lock of the canvas controls holds cables as well.
      if (event.button !== 0 || !onBend || !optionsStore.getState().nodesDraggable) return;
      const { points, key, id } = cable;
      const [p, q] = [points[run - 1], points[run]];
      if (!p || !q) return;
      event.stopPropagation();
      const level = Math.abs(p.y - q.y) < 0.01;
      const [startX, startY, zoom] = [event.clientX, event.clientY, getZoom()];
      const listening = new AbortController();
      const { signal } = listening;
      let corners: ReturnType<typeof withRunMoved> | null = null;
      const pull = (now: globalThis.PointerEvent) => {
        if (now.pointerId !== event.pointerId) return;
        const by = level ? now.clientY - startY : now.clientX - startX;
        if (!corners && Math.abs(by) < PULL_THRESHOLD) return;
        const moved = simplifyRoute([points[0], ...withRunMoved(points, run, by / zoom), points[points.length - 1]]).slice(1, -1);
        if (moved.length === 0 || moved.length > MAX_BENDS) return;
        corners = moved;
        canvas.bend({ key, corners });
      };
      const end = (kept: boolean) => {
        listening.abort();
        if (!corners) return;
        if (kept) onBend(id, canvas.bendsFor(key, corners));
        canvas.bend(null);
      };
      window.addEventListener('pointermove', pull, { signal });
      window.addEventListener('pointerup', () => end(true), { signal });
      window.addEventListener('pointercancel', () => end(false), { signal });
    },
    [canvas, optionsStore, getZoom],
  );
}
