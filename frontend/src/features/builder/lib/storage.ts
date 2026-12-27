import type { HardwareNode, StoragePool, StoragePoolLayout } from '../../../types';

/** A guest without a disk size is counted as 10 GB, as everywhere else. */
const DEFAULT_GUEST_DISK_GB = 10;

export const POOL_LAYOUTS: ReadonlyArray<{ id: StoragePoolLayout; label: string }> = [
  { id: 'single', label: 'Single disk' },
  { id: 'stripe', label: 'Stripe (no redundancy)' },
  { id: 'mirror', label: 'Mirror' },
  { id: 'raidz1', label: 'RAIDZ1' },
  { id: 'raidz2', label: 'RAIDZ2' },
  { id: 'raidz3', label: 'RAIDZ3' },
  { id: 'raid10', label: 'RAID 10' },
];

export const isPoolLayout = (value: unknown): value is StoragePoolLayout =>
  POOL_LAYOUTS.some(layout => layout.id === value);

export const poolLayoutLabel = (layout: string): string =>
  POOL_LAYOUTS.find(entry => entry.id === layout)?.label ?? layout;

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

const parity = (layout: string): number =>
  layout === 'raidz1' ? 1 : layout === 'raidz2' ? 2 : layout === 'raidz3' ? 3 : 0;

export function poolUsableGb(layout: string, sizes: readonly number[]): number {
  if (sizes.length === 0) return 0;
  const smallest = Math.min(...sizes);
  const n = sizes.length;
  switch (layout) {
    case 'single':
    case 'stripe':
      return sizes.reduce((sum, size) => sum + size, 0);
    case 'mirror':
      return smallest;
    case 'raidz1':
    case 'raidz2':
    case 'raidz3':
      return Math.max(0, n - parity(layout)) * smallest;
    case 'raid10':
      return Math.floor(n / 2) * smallest;
    default:
      return 0;
  }
}

/** How many failed disks the pool survives. */
export function poolTolerance(layout: string, disks: number): number {
  switch (layout) {
    case 'mirror':
      return Math.max(0, disks - 1);
    case 'raidz1':
    case 'raidz2':
    case 'raidz3':
      return parity(layout);
    case 'raid10':
      return 1;
    default:
      return 0;
  }
}

/** What the layout cannot use because the disks differ in size. */
export function poolWastedGb(layout: string, sizes: readonly number[]): number {
  if (sizes.length === 0) return 0;
  if (layout !== 'mirror' && layout !== 'raid10' && parity(layout) === 0) return 0;
  const smallest = Math.min(...sizes);
  return sizes.reduce((sum, size) => sum + size, 0) - sizes.length * smallest;
}

/** The guest disks planned on a pool, in GB. */
export function poolUsedGb(node: Pick<HardwareNode, 'vms'>, poolId: string): number {
  return (node.vms ?? []).reduce(
    (total, vm) =>
      vm.details?.pool === poolId ? total + (Number(vm.details?.disk_gb) || DEFAULT_GUEST_DISK_GB) : total,
    0,
  );
}

/** "16.0 TB" from 1000 GB, else "500 GB". */
export function formatCapacity(gb: number): string {
  return gb >= 1000 ? `${(gb / 1000).toFixed(1)} TB` : `${Math.round(gb)} GB`;
}

/**
 * Why the save would refuse a pool, as the server words it; null when it is accepted.
 * `pool` replaces the pool with the same id in the host's pools, or is added.
 */
export function poolProblem(
  host: Pick<HardwareNode, 'name' | 'details' | 'internal_components'>,
  pool: StoragePool,
): string | null {
  const others = storagePoolsOf(host).filter(entry => entry.id !== pool.id);
  const name = pool.name.trim();
  if (others.length >= 16) return `${host.name}: at most 16 storage pools`;
  if (name.length < 1 || [...name].length > 40 || others.some(entry => entry.name.trim().toLowerCase() === name.toLowerCase())) {
    return `${host.name}: pool names must be 1-40 characters and used once`;
  }
  if (!isPoolLayout(pool.layout)) return `${host.name}: pool ${name} has an unknown layout`;
  const disks = (host.internal_components ?? []).filter(component => component.type === 'disk');
  for (const id of pool.disks) {
    if (!disks.some(disk => disk.id === id)) {
      return `${host.name}: pool ${name} uses ${id}, which is not a disk of this host`;
    }
    const taken = others.find(entry => entry.disks.includes(id));
    if (taken) {
      const disk = disks.find(entry => entry.id === id);
      return `${host.name}: disk ${disk?.name ?? id} is in two pools`;
    }
  }
  const count = diskSizes(host, pool).length;
  if (pool.layout === 'single') {
    return count === 1 ? null : `${host.name}: a single-disk pool holds exactly one disk`;
  }
  const min = minPoolDisks(pool.layout);
  if (count < min) {
    return `${host.name}: pool ${name} needs at least ${min} disks for ${poolLayoutLabel(pool.layout)}`;
  }
  if (pool.layout === 'raid10' && count % 2 !== 0) {
    return `${host.name}: pool ${name} needs an even number of disks`;
  }
  return null;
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
