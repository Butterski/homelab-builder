import { describe, expect, it } from 'vitest';
import type { Edge } from '@xyflow/react';
import type { HardwareNode, HardwareSpec, HardwareType } from '../../../types';
import { findPath } from './path';

const node = (id: string, type: HardwareType, details?: HardwareSpec): HardwareNode => ({
  id,
  type,
  name: id,
  x: 0,
  y: 0,
  details,
});
const link = (source: string, target: string, data: Record<string, unknown> = {}): Edge => ({
  id: `${source}-${target}`,
  source,
  target,
  data: { connection_type: 'ethernet', ...data },
});

const nodes = [
  node('nas', 'nas'),
  node('switch-a', 'switch'),
  node('router-a', 'router', { uplink_down_mbps: 300, uplink_up_mbps: 50 }),
  node('internet', 'internet'),
  node('router-b', 'router', { uplink_down_mbps: 300, uplink_up_mbps: 100 }),
  node('switch-b', 'switch'),
  node('pc', 'pc'),
  node('alone', 'pc'),
];
const edges = [
  link('nas', 'switch-a', { speed: '2.5 GbE' }),
  link('switch-a', 'router-a', { speed: '1 GbE' }),
  link('internet', 'router-a'),
  link('internet', 'router-b'),
  link('router-b', 'switch-b', { speed: '1 GbE' }),
  link('switch-b', 'pc', { speed: '1 GbE' }),
];

describe('findPath', () => {
  it('walks over the Internet and finds the upload of the line as the slowest link', () => {
    const result = findPath(nodes, edges, 'nas', 'pc')!;
    expect(result.hops.map(hop => hop.nodeId)).toEqual([
      'nas',
      'switch-a',
      'router-a',
      'internet',
      'router-b',
      'switch-b',
      'pc',
    ]);
    expect(result.hops.map(hop => hop.link?.mbps ?? null)).toEqual([null, 2500, 1000, 50, 300, 1000, 1000]);
    expect(result.bottleneck).toBe(3);
    expect(result.hops[3].link).toEqual({ mbps: 50, kind: 'line', label: '50 Mbps upload' });
  });

  it('returns null for a device with no connection', () => {
    expect(findPath(nodes, edges, 'nas', 'alone')).toBeNull();
  });

  it('takes a VPN at the upload of one site and the download of the other', () => {
    const vpn = [...edges, link('router-a', 'router-b', { connection_type: 'vpn' })];
    const result = findPath(nodes, vpn, 'router-a', 'router-b')!;
    expect(result.hops[1].link).toEqual({ mbps: 50, kind: 'vpn', label: 'VPN, about 50 Mbps' });
  });

  it('reads Wi-Fi at its typical throughput and leaves unknown cables without a speed', () => {
    const result = findPath(
      [node('ap', 'access_point'), node('phone', 'pc'), node('sw', 'switch')],
      [link('ap', 'phone', { connection_type: 'wireless', wireless_standard: 'Wi-Fi 5' }), link('sw', 'ap')],
      'sw',
      'phone',
    )!;
    expect(result.hops[2].link).toEqual({ mbps: 400, kind: 'wifi', label: 'Wi-Fi 5, about 400 Mbps' });
    expect(result.hops[1].link?.mbps).toBeNull();
    expect(result.bottleneck).toBe(2);
  });
});

describe('findPath through a host with several NICs', () => {
  const hostNodes = [node('a', 'switch'), node('b', 'switch'), node('srv', 'server', { nic_count: 2 }), node('pc', 'pc'), node('tv', 'pc')];
  const hostEdges: Edge[] = [
    { ...link('a', 'srv'), sourceHandle: 'eth0', targetHandle: 'target-0' },
    { ...link('b', 'srv'), sourceHandle: 'eth0', targetHandle: 'nic-1' },
    { ...link('a', 'pc'), sourceHandle: 'eth1', targetHandle: 'target-0' },
    { ...link('b', 'tv'), sourceHandle: 'eth1', targetHandle: 'target-0' },
  ];

  it('reaches the host over its extra NIC', () => {
    expect(findPath(hostNodes, hostEdges, 'tv', 'srv')?.hops.map(hop => hop.nodeId)).toEqual(['tv', 'b', 'srv']);
    expect(findPath(hostNodes, hostEdges, 'srv', 'tv')?.hops.map(hop => hop.nodeId)).toEqual(['srv', 'b', 'tv']);
  });

  it('does not forward between the networks of its interfaces', () => {
    expect(findPath(hostNodes, hostEdges, 'pc', 'tv')).toBeNull();
  });
});
