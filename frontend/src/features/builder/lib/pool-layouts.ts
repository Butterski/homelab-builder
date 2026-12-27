import type { HardwareNode, StoragePool, StoragePoolLayout } from '../../../types';
import { diskSizes, minPoolDisks, storagePoolsOf } from './storage';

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
