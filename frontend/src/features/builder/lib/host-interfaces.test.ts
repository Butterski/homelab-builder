import { describe, expect, it } from 'vitest';
import type { HardwareNode } from '../../../types';
import { bondLabel, secondaryHandles, withNicCount } from './host-interfaces';
import { isSecondaryHandle, topHandleLeft } from './interface-handles';

const host = (details: HardwareNode['details']): HardwareNode => ({
  id: 'nas',
  type: 'nas',
  name: 'NAS',
  x: 0,
  y: 0,
  details,
});

describe('host interfaces', () => {
  it('places the top handles left of the uplink', () => {
    expect(topHandleLeft('bmc')).toBe(8);
    expect(topHandleLeft('nic-1')).toBe(20);
    expect(topHandleLeft('nic-2')).toBe(30);
    expect(topHandleLeft('nic-3')).toBe(40);
    expect(topHandleLeft('target-0')).toBe(50);
  });

  it('lists the extra handles of multi-NIC types only', () => {
    expect(secondaryHandles('nas', { nic_count: 3, bmc: true })).toEqual(['nic-1', 'nic-2', 'bmc']);
    expect(secondaryHandles('switch', { nic_count: 3, bmc: true })).toEqual([]);
    expect(isSecondaryHandle('nic-2')).toBe(true);
    expect(isSecondaryHandle('target-0')).toBe(false);
    expect(isSecondaryHandle('eth1')).toBe(false);
  });

  it('never drops a cabled NIC and prunes what the removed NICs held', () => {
    const node = host({
      nic_count: 4,
      host_ifaces: { 'nic-1': { role: 'storage' }, 'nic-3': { mode: 'dhcp' } },
      bonds: [
        { name: 'bond0', mode: '802.3ad', members: ['target-0', 'nic-3'] },
        { name: 'bond1', mode: 'active-backup', members: ['nic-1', 'nic-2', 'nic-3'] },
      ],
    });
    const edges = [{ source: 'sw', target: 'nas', sourceHandle: 'eth3', targetHandle: 'nic-2' }];
    const result = withNicCount(node, edges, 1);
    expect(result).toMatchObject({ count: 3, clamped: true });
    expect(result.details.nic_count).toBe(3);
    expect(result.details.host_ifaces).toEqual({ 'nic-1': { role: 'storage' } });
    expect(result.details.bonds).toEqual([{ name: 'bond1', mode: 'active-backup', members: ['nic-1', 'nic-2'] }]);

    const free = withNicCount(node, [], 1);
    expect(free).toMatchObject({ count: 1, clamped: false });
    expect(free.details.nic_count).toBeUndefined();
    expect(free.details.bonds).toBeUndefined();
  });

  it('names the bond of a cable', () => {
    const nas = host({ nic_count: 2, bonds: [{ name: 'bond0', mode: '802.3ad', members: ['target-0', 'nic-1'] }] });
    expect(bondLabel({ type: 'switch' }, 'eth1', nas, 'nic-1')).toBe('bond0 · LACP');
    expect(bondLabel(nas, 'eth0', { type: 'switch' }, 'target-0')).toBeNull();
  });
});
