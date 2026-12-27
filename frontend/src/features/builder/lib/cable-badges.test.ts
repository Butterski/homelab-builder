import { describe, expect, it } from 'vitest';
import type { Edge } from '@xyflow/react';
import type { HardwareNode } from '../../../types';
import { cableBadges, withCableBadges } from './cable-badges';

const host: HardwareNode = {
  id: 'host',
  type: 'server',
  name: 'Proxmox host',
  x: 0,
  y: 0,
  details: { nic_count: 2, bonds: [{ name: 'bond0', mode: '802.3ad', members: ['target-0', 'nic-1'] }] },
};
const nodes: HardwareNode[] = [
  host,
  { id: 'switch', type: 'switch', name: 'Core switch', x: 0, y: 0, details: { ports: 8 } },
  { id: 'net', type: 'internet', name: 'Internet', x: 0, y: 0 },
  { id: 'modem', type: 'modem', name: 'Modem', x: 0, y: 0, details: { uplink_down_mbps: 300, uplink_up_mbps: 50, uplink_kind: 'fiber' } },
];
const cable = (id: string, source: string, sourceHandle: string, target: string, targetHandle: string): Edge => ({
  id,
  source,
  sourceHandle,
  target,
  targetHandle,
  data: { connection_type: 'ethernet', speed: '2.5 GbE' },
});
const edges = [
  cable('a', 'switch', 'eth0', 'host', 'target-0'),
  cable('b', 'switch', 'eth1', 'host', 'nic-1'),
  cable('line', 'net', 'eth0', 'modem', 'target-0'),
];

describe('cableBadges', () => {
  it('names a bond on one of its cables only', () => {
    const badges = cableBadges(nodes, edges);
    expect(badges.get('a')).toEqual({ bond: 'bond0 · LACP', bondShown: true });
    expect(badges.get('b')).toEqual({ bond: 'bond0 · LACP', bondShown: false });
  });

  it('names the line on the cable to the Internet', () => {
    expect(cableBadges(nodes, edges).get('line')).toEqual({ line: '300/50 Mbps · Fiber' });
  });

  it('hands a cable whose badge did not change the object it got before', () => {
    const first = withCableBadges(edges, cableBadges(nodes, edges));
    const again = withCableBadges(edges, cableBadges([...nodes], edges));
    expect(again).toEqual(first);
    again.forEach((edge, index) => expect(edge).toBe(first[index]));
  });
});
