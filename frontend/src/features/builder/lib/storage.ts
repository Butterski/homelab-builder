import type { HardwareNode, StoragePool } from '../../../types';

// The pools of a host and the disks in them: what the store needs whenever
// components change. The layout math and the labels are in pool-layouts.ts,
// so this stays small in the script every page loads.

const CAPACITY = /^\s*(?:(\d+)\s*[x×]\s*)?(\d+(?:\.\d+)?)\s*(TB|T|GB|G)?\s*$/i;

/** A size as stored, in GB: a number is GB; text such as "4TB" or "2x 2TB"; anything else 0. */
export function capacityGb(value: unknown): number {
  if (typeof value === 'number') return Number.isFinite(value) && value > 0 ? value : 0;
  if (typeof value !== 'string') return 0;
  const match = value.match(CAPACITY);
  if (!match) return 0;
  const count = match[1] ? Number(match[1]) : 1;
  const unit = (match[3] ?? 'GB').toUpperCase();
  return count * Number(match[2]) * (unit.startsWith('T') ? 1000 : 1);
}

/** How many units a component stands for: its inventory quantity, at least 1. */
export function componentQuantity(details: { inventory_quantity?: unknown } | undefined): number {
  const quantity = Math.floor(Number(details?.inventory_quantity));
  return Number.isFinite(quantity) && quantity > 1 ? quantity : 1;
}

/** The pools planned on a host; malformed entries are left out. */
export function storagePoolsOf(node: Pick<HardwareNode, 'details'> | undefined): StoragePool[] {
  const pools = node?.details?.storage_pools;
  return Array.isArray(pools)
    ? pools.filter(
        (pool): pool is StoragePool =>
          !!pool && typeof pool.id === 'string' && typeof pool.name === 'string' && Array.isArray(pool.disks),
      )
    : [];
}

/** The sizes of a pool's disks: each pooled disk repeated by its quantity. */
export function diskSizes(node: Pick<HardwareNode, 'internal_components'>, pool: StoragePool): number[] {
  const sizes: number[] = [];
  for (const id of pool.disks) {
    const disk = node.internal_components?.find(component => component.id === id && component.type === 'disk');
    if (!disk) continue;
    const size = capacityGb(disk.details?.storage);
    for (let i = componentQuantity(disk.details); i > 0; i--) sizes.push(size);
  }
  return sizes;
}

export function minPoolDisks(layout: string): number {
  switch (layout) {
    case 'single':
      return 1;
    case 'stripe':
    case 'mirror':
      return 2;
    case 'raidz1':
      return 3;
    case 'raidz2':
      return 4;
    case 'raidz3':
      return 5;
    case 'raid10':
      return 4;
    default:
      return 0;
  }
}

type PoolHost = Pick<HardwareNode, 'details' | 'vms' | 'internal_components'>;

/** The host without the given pools: guests that used one no longer name it. */
export function withoutPools<T extends PoolHost>(node: T, poolIds: ReadonlySet<string>): T {
  if (poolIds.size === 0) return node;
  const pools = storagePoolsOf(node).filter(pool => !poolIds.has(pool.id));
  const details = { ...node.details };
  if (pools.length > 0) details.storage_pools = pools;
  else delete details.storage_pools;
  const vms = node.vms?.map(vm => {
    if (typeof vm.details?.pool !== 'string' || !poolIds.has(vm.details.pool)) return vm;
    const rest = { ...vm.details };
    delete rest.pool;
    return { ...vm, details: rest };
  });
  return { ...node, details, ...(vms ? { vms } : {}) };
}

/**
 * The host after its components changed: pools lose disks that are gone, and a pool
 * left under its layout's minimum, a RAID 10 left with an odd count or a single-disk
 * pool not left with one disk is removed with the guests' links to it. The same rule
 * as the backend's dropDiskFromPools.
 */
export function withPoolsOfComponents<T extends PoolHost>(node: T): T {
  const pools = storagePoolsOf(node);
  if (pools.length === 0) return node;
  const disks = new Set(
    (node.internal_components ?? []).filter(component => component.type === 'disk').map(component => component.id),
  );
  const dropped = new Set<string>();
  const kept = pools.map(pool => {
    const remaining = pool.disks.filter(id => disks.has(id));
    const touched = remaining.length !== pool.disks.length;
    const next = touched ? { ...pool, disks: remaining } : pool;
    const count = diskSizes(node, next).length;
    if (
      (touched && count < minPoolDisks(pool.layout)) ||
      (pool.layout === 'single' && count !== 1) ||
      (pool.layout === 'raid10' && count % 2 !== 0)
    ) {
      dropped.add(pool.id);
    }
    return next;
  });
  if (dropped.size === 0 && kept.every((pool, index) => pool === pools[index])) return node;
  const details = { ...node.details, storage_pools: kept };
  return withoutPools({ ...node, details }, dropped);
}
