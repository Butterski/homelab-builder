import { useState } from 'react';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { Button } from '../../../components/ui/button';
import { Input } from '../../../components/ui/input';
import { Label } from '../../../components/ui/label';
import { randomUUID } from '../../../lib/uuid';
import type { StoragePool, StoragePoolLayout } from '../../../types';
import { useBuilderStore } from '../store/builder-store';
import {
  POOL_LAYOUTS,
  componentQuantity,
  diskSizes,
  formatCapacity,
  poolLayoutLabel,
  poolProblem,
  poolTolerance,
  poolUsableGb,
  poolUsedGb,
  poolWastedGb,
  storagePoolsOf,
  withoutPools,
} from '../lib/storage';

/** Replaces the host's pools, unless the build is under review or not loaded. */
function writePools(nodeId: string, pools: StoragePool[]): boolean {
  const state = useBuilderStore.getState();
  if (state.proposalPreview !== null || state.buildStatus !== 'ready') return false;
  const node = state.hardwareNodes.find(entry => entry.id === nodeId);
  if (!node) return false;
  const details = { ...node.details };
  if (pools.length > 0) details.storage_pools = pools;
  else delete details.storage_pools;
  state.updateHardware(nodeId, { details });
  return true;
}

/** Removes a pool; the guests that used it no longer name it. */
function removePool(nodeId: string, poolId: string): boolean {
  const state = useBuilderStore.getState();
  if (state.proposalPreview !== null || state.buildStatus !== 'ready') return false;
  const node = state.hardwareNodes.find(entry => entry.id === nodeId);
  if (!node) return false;
  const next = withoutPools(node, new Set([poolId]));
  state.updateHardware(nodeId, { details: next.details, vms: next.vms });
  return true;
}

/** The storage pools of a host with disks: what each holds, survives and has left. */
export function StoragePoolsSection({ nodeId }: { nodeId: string }) {
  const { node, locked } = useBuilderStore(
    useShallow(state => ({
      node: state.hardwareNodes.find(entry => entry.id === nodeId),
      locked: state.proposalPreview !== null || state.buildStatus !== 'ready',
    })),
  );
  const [draft, setDraft] = useState<StoragePool | null>(null);
  if (!node) return null;
  const disks = (node.internal_components ?? []).filter(component => component.type === 'disk');
  if (disks.length === 0) return null;
  const pools = storagePoolsOf(node);

  const save = () => {
    if (!draft || poolProblem(node, draft)) return;
    const named = { ...draft, name: draft.name.trim() };
    const next = pools.some(pool => pool.id === named.id)
      ? pools.map(pool => (pool.id === named.id ? named : pool))
      : [...pools, named];
    if (writePools(nodeId, next)) setDraft(null);
  };

  const problem = draft ? poolProblem(node, draft) : null;
  const takenElsewhere = new Set(
    pools.filter(pool => pool.id !== draft?.id).flatMap(pool => pool.disks),
  );

  return (
    <section className="space-y-3 pt-4 border-t" aria-label="Storage pools">
      <div className="flex items-center justify-between">
        <h4 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
          Storage pools ({pools.length})
        </h4>
        {!draft && (
          <Button
            variant="outline"
            size="sm"
            className="h-7 text-xs"
            disabled={locked}
            onClick={() => setDraft({ id: randomUUID(), name: '', layout: 'mirror', disks: [] })}
          >
            <Plus className="size-3.5" /> Add a pool
          </Button>
        )}
      </div>

      {pools.map(pool => {
        const sizes = diskSizes(node, pool);
        const usable = poolUsableGb(pool.layout, sizes);
        const used = poolUsedGb(node, pool.id);
        const wasted = poolWastedGb(pool.layout, sizes);
        const survives = poolTolerance(pool.layout, sizes.length);
        const share = usable > 0 ? Math.min(100, (used / usable) * 100) : 0;
        const members = pool.disks
          .map(id => disks.find(disk => disk.id === id))
          .filter(disk => disk !== undefined)
          .map(disk => `${disk.name} × ${componentQuantity(disk.details)}`);
        return (
          <div key={pool.id} className="rounded-lg border bg-background/60 p-2.5 space-y-1.5">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="text-sm font-medium truncate">{pool.name}</div>
                <div className="text-xs text-muted-foreground">{poolLayoutLabel(pool.layout)}</div>
              </div>
              <div className="flex gap-1 shrink-0">
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-7"
                  title={`Edit ${pool.name}`}
                  disabled={locked}
                  onClick={() => setDraft({ ...pool, disks: [...pool.disks] })}
                >
                  <Pencil className="size-3.5" />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-7"
                  title={`Remove ${pool.name}`}
                  disabled={locked}
                  onClick={() => removePool(nodeId, pool.id)}
                >
                  <Trash2 className="size-3.5" />
                </Button>
              </div>
            </div>
            <div className="text-xs text-muted-foreground">{members.join(', ') || 'No disks'}</div>
            <div className="text-xs">
              <span className="font-mono">{formatCapacity(usable)}</span> usable ·{' '}
              {survives > 0 ? `Survives ${survives} failed disk${survives === 1 ? '' : 's'}` : 'No redundancy'}
            </div>
            <div
              className="h-1.5 rounded-full bg-muted overflow-hidden"
              role="meter"
              aria-label={`Planned use of ${pool.name}`}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(share)}
            >
              <div
                className={share > 90 ? 'h-full bg-destructive' : 'h-full bg-primary'}
                style={{ width: `${share}%` }}
              />
            </div>
            <div className="text-xs text-muted-foreground">
              <span className="font-mono">{Math.round(used)}</span> of{' '}
              <span className="font-mono">{Math.round(usable)}</span> GB planned
            </div>
            {wasted > 0 && (
              <div className="text-xs text-muted-foreground">
                <span className="font-mono">{Math.round(wasted)}</span> GB unused because the disks differ in size
              </div>
            )}
          </div>
        );
      })}

      {draft && (
        <div className="rounded-lg border bg-muted/30 p-3 space-y-2">
          <div className="grid grid-cols-2 gap-2">
            <div>
              <Label htmlFor="pool-name" className="text-[10px]">
                Name
              </Label>
              <Input
                id="pool-name"
                className="h-7 text-xs"
                maxLength={40}
                placeholder="tank"
                value={draft.name}
                onChange={e => setDraft({ ...draft, name: e.target.value })}
              />
            </div>
            <div>
              <Label htmlFor="pool-layout" className="text-[10px]">
                Layout
              </Label>
              <select
                id="pool-layout"
                className="w-full h-7 text-xs rounded-md border bg-background px-2"
                value={draft.layout}
                onChange={e => setDraft({ ...draft, layout: e.target.value as StoragePoolLayout })}
              >
                {POOL_LAYOUTS.map(layout => (
                  <option key={layout.id} value={layout.id}>
                    {layout.label}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <fieldset className="space-y-1">
            <legend className="text-[10px] font-medium">Disks</legend>
            {disks
              .filter(disk => !takenElsewhere.has(disk.id))
              .map(disk => (
                <label key={disk.id} className="flex items-center gap-2 text-xs">
                  <input
                    type="checkbox"
                    checked={draft.disks.includes(disk.id)}
                    onChange={e =>
                      setDraft({
                        ...draft,
                        disks: e.target.checked
                          ? [...draft.disks, disk.id]
                          : draft.disks.filter(id => id !== disk.id),
                      })
                    }
                  />
                  {disk.name} × {componentQuantity(disk.details)}
                </label>
              ))}
          </fieldset>
          {problem && (
            <p className="text-xs text-destructive" role="alert">
              {problem}
            </p>
          )}
          <div className="flex gap-2 pt-1">
            <Button size="sm" className="h-7 text-xs" disabled={locked || problem !== null} onClick={save}>
              Save pool
            </Button>
            <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => setDraft(null)}>
              Cancel
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}
