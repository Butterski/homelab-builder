import { describe, expect, it } from 'vitest';
import type { HardwareComponent, HardwareNode, StoragePool } from '../../../types';
import { hostStorageGb } from './resource-usage';
import { capacityGb, diskSizes, withPoolsOfComponents } from './storage';
import { poolProblem, poolTolerance, poolUsableGb, poolUsedGb, poolWastedGb } from './pool-layouts';

const disk = (id: string, storage: unknown, quantity?: number): HardwareComponent => ({
  id,
  type: 'disk',
  name: `Disk ${id}`,
  details: { storage: storage as number, ...(quantity ? { inventory_quantity: quantity } : {}) },
});

const host = (components: HardwareComponent[], pools: StoragePool[] = []): HardwareNode => ({
  id: 'nas',
  type: 'nas',
  name: 'NAS',
  x: 0,
  y: 0,
  details: { storage_pools: pools },
  internal_components: components,
});

describe('capacityGb', () => {
  it('reads numbers and sizes with units', () => {
    expect(capacityGb('2x 2TB')).toBe(4000);
    expect(capacityGb('500GB')).toBe(500);
    expect(capacityGb('4 T')).toBe(4000);
    expect(capacityGb('3 × 1.5TB')).toBe(4500);
    expect(capacityGb(250)).toBe(250);
    expect(capacityGb('fast SSD')).toBe(0);
    expect(capacityGb(undefined)).toBe(0);
  });
});

describe('pool math', () => {
  it('raidz2 of 6 × 4000 gives 16000 usable and survives 2', () => {
    const sizes = Array(6).fill(4000);
    expect(poolUsableGb('raidz2', sizes)).toBe(16000);
    expect(poolTolerance('raidz2', 6)).toBe(2);
    expect(poolWastedGb('raidz2', sizes)).toBe(0);
  });

  it('a mirror of 2000 + 4000 gives 2000 usable and wastes 2000', () => {
    expect(poolUsableGb('mirror', [2000, 4000])).toBe(2000);
    expect(poolWastedGb('mirror', [2000, 4000])).toBe(2000);
    expect(poolTolerance('mirror', 2)).toBe(1);
  });

  it('stripes add up and survive nothing; raid10 halves', () => {
    expect(poolUsableGb('stripe', [1000, 2000])).toBe(3000);
    expect(poolWastedGb('stripe', [1000, 2000])).toBe(0);
    expect(poolTolerance('stripe', 2)).toBe(0);
    expect(poolUsableGb('raid10', [4000, 4000, 4000, 4000])).toBe(8000);
    expect(poolTolerance('raid10', 4)).toBe(1);
  });

  it('counts a component with inventory_quantity 3 as three disks', () => {
    const node = host([disk('a', 4000, 3)]);
    expect(diskSizes(node, { id: 'p', name: 'tank', layout: 'raidz1', disks: ['a'] })).toEqual([
      4000, 4000, 4000,
    ]);
  });

  it('sums guest disks on a pool, 10 GB when unset', () => {
    const node: HardwareNode = {
      ...host([]),
      vms: [
        { id: 'a', name: 'a', type: 'vm', status: 'running', details: { pool: 'p', disk_gb: 100 } },
        { id: 'b', name: 'b', type: 'lxc', status: 'stopped', details: { pool: 'p' } },
        { id: 'c', name: 'c', type: 'lxc', status: 'running', details: { disk_gb: 50 } },
      ],
    };
    expect(poolUsedGb(node, 'p')).toBe(110);
  });
});

describe('hostStorageGb', () => {
  it('counts quantities, pools by their usable size, and the system disk', () => {
    const components = [disk('a', 4000), disk('b', 4000), disk('c', '1TB', 2)];
    const pools: StoragePool[] = [{ id: 'p', name: 'tank', layout: 'mirror', disks: ['a', 'b'] }];
    expect(hostStorageGb({ storage: 500, storage_pools: pools }, components)).toBe(500 + 4000 + 2000);
    expect(hostStorageGb({ storage: 500 }, components)).toBe(500 + 8000 + 2000);
  });
});

describe('poolProblem', () => {
  const components = [disk('a', 4000), disk('b', 4000), disk('c', 4000)];
  const existing: StoragePool = { id: 'p1', name: 'tank', layout: 'mirror', disks: ['a', 'b'] };
  const node = host(components, [existing]);
  const pool = (over: Partial<StoragePool>): StoragePool => ({
    id: 'p2',
    name: 'fast',
    layout: 'single',
    disks: ['c'],
    ...over,
  });

  it('accepts a valid pool and the edit of an existing one', () => {
    expect(poolProblem(node, pool({}))).toBeNull();
    expect(poolProblem(node, { ...existing, name: 'tank2' })).toBeNull();
  });

  it('gives the reason the save would refuse', () => {
    expect(poolProblem(node, pool({ name: 'tank' }))).toBe('NAS: pool names must be 1-40 characters and used once');
    expect(poolProblem(node, pool({ name: 'Tank' }))).toBe('NAS: pool names must be 1-40 characters and used once');
    expect(poolProblem(node, pool({ disks: ['a'] }))).toBe('NAS: disk Disk a is in two pools');
    expect(poolProblem(node, pool({ disks: ['zz'] }))).toBe(
      'NAS: pool fast uses zz, which is not a disk of this host',
    );
    expect(poolProblem(node, pool({ layout: 'raidz1' }))).toBe(
      'NAS: pool fast needs at least 3 disks for RAIDZ1',
    );
    expect(poolProblem(host(components), pool({ layout: 'single', disks: ['a', 'b'] }))).toBe(
      'NAS: a single-disk pool holds exactly one disk',
    );
    expect(
      poolProblem(host([...components, disk('d', 4000), disk('e', 4000)]), pool({ layout: 'raid10', disks: ['a', 'b', 'c', 'd', 'e'] })),
    ).toBe('NAS: pool fast needs an even number of disks');
  });
});

describe('withPoolsOfComponents', () => {
  it('removes a RAID 10 left with an odd number of disks, as the backend does', () => {
    const six = ['a', 'b', 'c', 'd', 'e', 'f'].map(id => disk(id, 4000));
    const node = host(six.slice(0, 5), [{ id: 'p1', name: 'fast', layout: 'raid10', disks: six.map(d => d.id) }]);
    node.vms = [{ id: 'vm1', name: 'VM', type: 'vm', details: { pool: 'p1' }, status: 'running' }];
    const next = withPoolsOfComponents(node);
    expect(next.details?.storage_pools).toBeUndefined();
    expect(next.vms?.[0].details?.pool).toBeUndefined();
  });

  it('keeps a RAID 10 left with an even number of disks', () => {
    const six = ['a', 'b', 'c', 'd', 'e', 'f'].map(id => disk(id, 4000));
    const node = host(six.slice(0, 4), [{ id: 'p1', name: 'fast', layout: 'raid10', disks: six.map(d => d.id) }]);
    expect(withPoolsOfComponents(node).details?.storage_pools?.[0].disks).toEqual(['a', 'b', 'c', 'd']);
  });
});
