import { useEffect, useMemo } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { X } from 'lucide-react';
import { Button } from '../../../components/ui/button';
import { isNetworkNode } from '../../../lib/hardware-config';
import { useBuilderStore } from '../store/builder-store';
import { findPath } from '../lib/path';
import { useBarPlacement } from '../hooks/use-header-bottom';

/** The path finder: every hop between two devices and the slowest link on the way. */
export function PathBar() {
  const { pathTool, hardwareNodes, edges, setPathTarget, endPath } = useBuilderStore(
    useShallow(state => ({
      pathTool: state.pathTool,
      hardwareNodes: state.hardwareNodes,
      edges: state.edges,
      setPathTarget: state.setPathTarget,
      endPath: state.endPath,
    })),
  );
  const from = pathTool ? hardwareNodes.find(node => node.id === pathTool.fromId) : undefined;

  // The device the path starts from was deleted.
  useEffect(() => {
    if (pathTool && !from) endPath();
  }, [pathTool, from, endPath]);

  const targets = useMemo(
    () =>
      pathTool
        ? hardwareNodes
            .filter(node => node.id !== pathTool.fromId && isNetworkNode(node.type))
            .sort((a, b) => a.name.localeCompare(b.name))
        : [],
    [hardwareNodes, pathTool],
  );
  const toId = pathTool?.toId && targets.some(node => node.id === pathTool.toId) ? pathTool.toId : null;
  const result = useMemo(
    () => (pathTool && toId ? findPath(hardwareNodes, edges, pathTool.fromId, toId) : null),
    [hardwareNodes, edges, pathTool, toId],
  );
  const { ref, style } = useBarPlacement();

  if (!pathTool || !from) return null;

  return (
    <div
      ref={ref}
      className="pointer-events-none absolute z-20 flex justify-center px-4"
      style={style}
      data-hide-export="true"
    >
      <div
        role="region"
        aria-label="Path"
        className="builder-glass-panel pointer-events-auto flex max-w-full flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-sm"
      >
        <label className="flex items-center gap-2">
          <span>From {from.name} to</span>
          <select
            aria-label="Path target"
            value={toId ?? ''}
            onChange={event => setPathTarget(event.target.value || null)}
            // The canvas ignores keys typed in a select, so the bar closes itself.
            onKeyDown={event => {
              if (event.key === 'Escape') endPath();
            }}
            className="h-8 rounded-md border border-input bg-background px-2 text-xs"
          >
            <option value="">Choose a device…</option>
            {targets.map(node => (
              <option key={node.id} value={node.id}>
                {node.name}
              </option>
            ))}
          </select>
        </label>
        {toId && !result && <span className="text-muted-foreground">No connection between them.</span>}
        {result && (
          <>
            <span className="min-w-0">
              {result.hops.map(hop => (hop.link ? `${hop.name} · ${hop.link.label}` : hop.name)).join(' → ')}
            </span>
            <span className="text-muted-foreground">
              {result.bottleneck !== null
                ? `Slowest link: ${result.hops[result.bottleneck].link!.label}`
                : 'The speed of some links is not set'}
            </span>
          </>
        )}
        <Button variant="ghost" size="icon" className="size-7" onClick={endPath} title="Close the path" aria-label="Close the path">
          <X className="size-4" aria-hidden="true" />
        </Button>
      </div>
    </div>
  );
}
