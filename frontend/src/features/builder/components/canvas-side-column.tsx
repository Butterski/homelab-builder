import type { CSSProperties } from 'react';
import { cn } from '../../../lib/utils';
import { HEADER_BOTTOM_VAR, useHeaderBottomPx } from '../hooks/use-header-bottom';
import { useBuilderStore } from '../store/builder-store';
import { LiveResourceDashboard } from './live-resource-dashboard';
import { NodePropertiesPanel } from './node-properties-panel';

/**
 * The right-hand column over the canvas: the resource usage card, and below it
 * the properties of the selected device. One flex column, so the panel starts
 * below the card, folded or open, without measuring anything. On a phone the
 * card hides while the panel is open, and the panel starts below the header.
 * `builder-resource-dashboard` is what index.css moves below a wrapping header
 * and what the bars at the top of the canvas keep clear of.
 */
export function CanvasSideColumn() {
  const propertiesOpen = useBuilderStore(state => state.selectedNodeId !== null);
  const headerBottom = useHeaderBottomPx();
  return (
    <div
      className={cn(
        // The max height leaves room for index.css moving the column down to 4.25rem on a narrow canvas.
        'builder-resource-dashboard tour-properties pointer-events-none absolute right-4 top-4 z-50 flex max-h-[calc(100%-5.25rem)] flex-col items-end gap-2',
        propertiesOpen &&
          'max-md:!top-[calc(var(--builder-header-bottom)+0.5rem)] max-md:max-h-[calc(100%-var(--builder-header-bottom)-1.5rem)]',
      )}
      // Only this column's own subtree reads the variable: no card is restyled when it changes.
      style={{ [HEADER_BOTTOM_VAR]: `${headerBottom}px` } as CSSProperties}
      data-hide-export="true"
    >
      <LiveResourceDashboard />
      {propertiesOpen && <NodePropertiesPanel />}
    </div>
  );
}
