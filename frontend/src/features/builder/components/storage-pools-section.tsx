import { useState } from 'react';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { Button } from '../../../components/ui/button';
import { Input } from '../../../components/ui/input';
import { Label } from '../../../components/ui/label';
import { TickBox } from '../../../components/ui/tick-box';
import { formatStorage } from '../../../lib/format';
import { randomUUID } from '../../../lib/uuid';
import type { StoragePool, StoragePoolLayout } from '../../../types';
import { useBuilderStore } from '../store/builder-store';
import { FIELD_LABEL, SECTION_HEADING } from './panel-styles';
import { capacityGb, componentQuantity, diskSizes, storagePoolsOf, withoutPools } from '../lib/storage';
import {
  POOL_LAYOUTS,
  poolLayoutLabel,
  poolProblem,
  poolTolerance,
  poolUsableGb,
  poolUsedGb,
  poolWastedGb,
} from '../lib/pool-layouts';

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

const COUNT_WORDS = ['no', 'one', 'two', 'three'];

/** "4 × 8 TB", or "2 × 4 TB, 1 × 8 TB" when the sizes differ: largest first. */
function describeDisks(sizes: readonly number[]): string {
  const counts = new Map<number, number>();
  for (const size of sizes) counts.set(size, (counts.get(size) ?? 0) + 1);
  return [...counts]
    .sort(([a], [b]) => b - a)
    .map(([size, count]) => `${count} × ${size > 0 ? formatStorage(size) : 'size not set'}`)
    .join(', ');
}

/** "24 TB usable, survives one failed disk". */
function describeRedundancy(usableGb: number, survives: number): string {
  const tolerance =
    survives > 0
      ? `survives ${COUNT_WORDS[survives] ?? survives} failed disk${survives === 1 ? '' : 's'}`
      : 'no redundancy';
  return `${formatStorage(usableGb)} usable, ${tolerance}`;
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
  // Disks often share a name ("8 TB disk"): the form numbers them in the order of the component list.
  const diskLabel = (index: number) => {
    const disk = disks[index];
    const size = capacityGb(disk.details?.storage);
    const quantity = componentQuantity(disk.details);
    const sizeText = size > 0 ? formatStorage(size) : 'size not set';
    return `Disk ${index + 1}, ${quantity > 1 ? `${quantity} × ${sizeText}` : sizeText}`;
  };

  return (
    <section className="space-y-3 pt-4 border-t" aria-label="Storage pools">
      <div className="flex items-center justify-between">
        <h4 className={SECTION_HEADING}>Storage pools ({pools.length})</h4>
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
            <div className="text-xs text-muted-foreground">{describeDisks(sizes) || 'No disks'}</div>
            <div className="text-xs">{describeRedundancy(usable, survives)}</div>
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
              {formatStorage(used)} of {formatStorage(usable)} planned
            </div>
            {wasted > 0 && (
              <div className="text-xs text-muted-foreground">
                {formatStorage(wasted)} unused because the disks differ in size
              </div>
            )}
          </div>
        );
      })}

      {draft && (
        <div className="rounded-lg border bg-muted/30 p-3 space-y-2">
          <div className="grid grid-cols-2 gap-2">
            <div>
              <Label htmlFor="pool-name" className={FIELD_LABEL}>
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
              <Label htmlFor="pool-layout" className={FIELD_LABEL}>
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
            <legend className={`${FIELD_LABEL} mb-1`}>Disks</legend>
            {disks.map((disk, index) =>
              takenElsewhere.has(disk.id) ? null : (
                <label key={disk.id} className="flex items-center gap-2 text-xs">
                  <TickBox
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
                  {diskLabel(index)}
                </label>
              ),
            )}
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
