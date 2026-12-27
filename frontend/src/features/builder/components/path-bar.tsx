import { useEffect, useId, useMemo, useState, type KeyboardEvent } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { ChevronDown, X } from 'lucide-react';
import { Button } from '../../../components/ui/button';
import { isNetworkNode } from '../../../lib/hardware-config';
import { plural } from '../../../lib/format';
import type { HardwareNode } from '../../../types';
import { useBuilderStore } from '../store/builder-store';
import { findPath, type PathResult } from '../lib/path';
import { useBarPlacement } from '../hooks/use-header-bottom';

/** How many devices the far-end picker lists at once: a build of 1000 devices draws 8 rows, not 1000 options. */
const SHOWN_MATCHES = 8;

/** "5 hops. Slowest link: 50 Mbps upload." */
function pathSummary(result: PathResult): string {
  const hops = plural(result.hops.length - 1, 'hop');
  if (result.bottleneck === null) return `${hops}. The speed of some links is not set.`;
  return `${hops}. Slowest link: ${result.hops[result.bottleneck].link!.label}.`;
}

/**
 * Picks the far end of the path by typing part of its name. Only the first
 * matches are drawn, so the picker costs the same at 10 devices and at 1000.
 */
function TargetPicker({
  targets,
  value,
  onChange,
  onClose,
}: {
  targets: HardwareNode[];
  value: HardwareNode | undefined;
  onChange: (id: string) => void;
  onClose: () => void;
}) {
  const listId = useId();
  const [query, setQuery] = useState<string | null>(null);
  const [active, setActive] = useState(0);
  const open = query !== null;
  const matches = useMemo(() => {
    if (query === null) return [];
    const needle = query.trim().toLowerCase();
    const found: HardwareNode[] = [];
    for (const node of targets) {
      if (needle && !node.name.toLowerCase().includes(needle)) continue;
      found.push(node);
      if (found.length === SHOWN_MATCHES) break;
    }
    return found;
  }, [targets, query]);

  const choose = (node: HardwareNode) => {
    onChange(node.id);
    setQuery(null);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    // The canvas ignores keys typed in a field, so the picker handles Escape itself.
    if (event.key === 'Escape') {
      event.preventDefault();
      if (open) setQuery(null);
      else onClose();
    } else if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (!open) setQuery('');
      else setActive(index => Math.min(index + 1, matches.length - 1));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActive(index => Math.max(index - 1, 0));
    } else if (event.key === 'Enter' && open && matches[active]) {
      event.preventDefault();
      choose(matches[active]);
    }
  };

  return (
    <div className="relative">
      <input
        role="combobox"
        aria-label="Path target"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={open && matches[active] ? `${listId}-${matches[active].id}` : undefined}
        autoFocus={!value}
        placeholder="Type a device name"
        value={query ?? value?.name ?? ''}
        onChange={event => {
          setQuery(event.target.value);
          setActive(0);
        }}
        onClick={() => {
          if (query === null) setQuery('');
        }}
        onBlur={() => setQuery(null)}
        onKeyDown={onKeyDown}
        className="h-8 w-48 rounded-md border border-input bg-background px-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      />
      {open && (
        <ul
          id={listId}
          role="listbox"
          aria-label="Devices"
          className="absolute left-0 top-full z-30 mt-1 max-h-72 w-64 max-w-[calc(100vw-2rem)] overflow-y-auto rounded-md border bg-popover p-1 text-sm text-popover-foreground shadow-md"
        >
          {matches.length === 0 && <li className="px-2 py-1.5 text-muted-foreground">No device of that name</li>}
          {matches.map((node, index) => (
            <li
              key={node.id}
              id={`${listId}-${node.id}`}
              role="option"
              aria-selected={index === active}
              // Before the input's blur, which would close the list.
              onMouseDown={event => {
                event.preventDefault();
                choose(node);
              }}
              onMouseEnter={() => setActive(index)}
              className={`cursor-pointer truncate rounded-sm px-2 py-1.5 ${index === active ? 'bg-accent text-accent-foreground' : ''}`}
            >
              {node.name}
            </li>
          ))}
          {matches.length === SHOWN_MATCHES && (
            <li className="px-2 py-1 text-xs text-muted-foreground" aria-hidden="true">
              Type more of the name to find others.
            </li>
          )}
        </ul>
      )}
    </div>
  );
}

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
  const [showHops, setShowHops] = useState(false);
  const fromId = pathTool?.fromId;
  const from = fromId ? hardwareNodes.find(node => node.id === fromId) : undefined;

  // The device the path starts from was deleted.
  useEffect(() => {
    if (pathTool && !from) endPath();
  }, [pathTool, from, endPath]);

  const targets = useMemo(
    () =>
      fromId
        ? hardwareNodes
            .filter(node => node.id !== fromId && isNetworkNode(node.type))
            .sort((a, b) => a.name.localeCompare(b.name))
        : [],
    [hardwareNodes, fromId],
  );
  const to = pathTool?.toId ? targets.find(node => node.id === pathTool.toId) : undefined;
  const toId = to?.id ?? null;
  const result = useMemo(
    () => (fromId && toId ? findPath(hardwareNodes, edges, fromId, toId) : null),
    [hardwareNodes, edges, fromId, toId],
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
        className="builder-glass-panel pointer-events-auto max-w-full px-3 py-2 text-sm"
      >
        <div className="flex items-center gap-3">
          <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
            <div className="flex items-center gap-2">
              <span className="whitespace-nowrap">From {from.name} to</span>
              <TargetPicker targets={targets} value={to} onChange={setPathTarget} onClose={endPath} />
            </div>
            {toId && !result && <span className="text-muted-foreground">No connection between them.</span>}
            {result && (
              <>
                <span>{pathSummary(result)}</span>
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-7 gap-1 px-2 text-xs"
                  aria-expanded={showHops}
                  onClick={() => setShowHops(shown => !shown)}
                >
                  {showHops ? 'Hide the hops' : 'Show the hops'}
                  <ChevronDown
                    className={`size-3.5 ${showHops ? 'rotate-180' : ''}`}
                    aria-hidden="true"
                  />
                </Button>
              </>
            )}
          </div>
          <Button
            variant="ghost"
            size="icon"
            className="ml-auto size-7 shrink-0"
            onClick={endPath}
            title="Close the path"
            aria-label="Close the path"
          >
            <X className="size-4" aria-hidden="true" />
          </Button>
        </div>
        {result && showHops && (
          <ol className="mt-2 max-h-60 list-decimal space-y-0.5 overflow-y-auto border-t pt-2 pl-6 text-sm">
            {result.hops.map((hop, index) => (
              <li key={`${hop.nodeId}-${index}`}>
                {hop.name}
                {hop.link && (
                  <span
                    className={
                      index === result.bottleneck ? 'text-status-warn' : 'text-muted-foreground'
                    }
                  >
                    , over {hop.link.label}
                    {index === result.bottleneck ? ' (slowest)' : ''}
                  </span>
                )}
              </li>
            ))}
          </ol>
        )}
      </div>
    </div>
  );
}
