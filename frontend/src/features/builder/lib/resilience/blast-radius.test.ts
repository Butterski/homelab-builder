import { describe, expect, it } from 'vitest';
import type { Edge } from '@xyflow/react';
import type { HardwareNode, HardwareSpec, HardwareType, VirtualMachine } from '../../../../types';
import { blastRadius, dnsServersFrom, singlePointsOfFailure, type BlastInput } from './blast-radius';
import type { TrafficReport } from '../../../traffic/api/traffic';

const node = (id: string, type: HardwareType, details?: HardwareSpec, vms?: VirtualMachine[]): HardwareNode => ({
  id,
  type,
  name: id,
  x: 0,
  y: 0,
  details,
  vms,
});
const guest = (id: string) => ({ id, name: id, type: 'container' }) as VirtualMachine;
let n = 0;
const link = (source: string, target: string, sourceHandle?: string): Edge => ({
  id: `e${n++}`,
  source,
  target,
  sourceHandle,
  data: { connection_type: 'ethernet' },
});
const power = (socketOwner: string, socket: number, consumer: string, input = 0): Edge => ({
  id: `p${n++}`,
  source: socketOwner,
  sourceHandle: `pwr-out-${socket}`,
  target: consumer,
  targetHandle: `pwr-in-${input}`,
  data: { connection_type: 'power' },
});
const input = (nodes: HardwareNode[], edges: Edge[], dnsServers: BlastInput['dnsServers'] = []): BlastInput => ({
  nodes,
  edges,
  dnsServers,
});
const sorted = (set: Set<string>) => [...set].sort();

describe('blastRadius: network', () => {
  const nodes = [
    node('router', 'router'),
    node('core', 'switch'),
    node('access', 'switch'),
    node('nas', 'nas', undefined, [guest('jellyfin')]),
    node('pc', 'pc'),
  ];
  const edges = [link('router', 'core'), link('core', 'nas'), link('core', 'access'), link('access', 'pc')];

  it('cuts off everything behind a failed router, with the guests', () => {
    const result = blastRadius(input(nodes, edges), 'router');
    expect(sorted(result.cutOff)).toEqual(['access', 'core', 'nas', 'pc']);
    expect(result.guestsDown).toEqual(['jellyfin']);
    expect(sorted(result.down)).toEqual(['router']);
    expect(result.impact).toBe(5);
  });

  it('cuts off only what is behind a failed access switch', () => {
    const result = blastRadius(input(nodes, edges), 'access');
    expect(sorted(result.cutOff)).toEqual(['pc']);
    expect(result.guestsDown).toEqual([]);
  });

  it('does not forward through a secondary interface of a host', () => {
    const multi = [...nodes, node('storage', 'switch'), node('san', 'nas')];
    const multiEdges = [...edges, link('nas', 'storage', 'nic-1'), link('storage', 'san')];
    // The storage switch was never reached through the NAS, so losing the NAS cuts nothing behind it.
    const result = blastRadius(input(multi, multiEdges), 'core');
    expect(result.cutOff.has('storage')).toBe(false);
    expect(result.cutOff.has('nas')).toBe(true);
  });

  it('reports devices that lose the Internet but keep their gateway', () => {
    const net = [node('internet', 'internet'), node('modem', 'modem'), ...nodes];
    const netEdges = [link('internet', 'modem'), link('modem', 'router'), ...edges];
    const result = blastRadius(input(net, netEdges), 'modem');
    expect(sorted(result.noInternet)).toEqual(['access', 'core', 'nas', 'pc', 'router']);
    expect(result.cutOff.size).toBe(0);
  });
});

describe('blastRadius: power', () => {
  it('drops a single-PSU server on a failed UPS, keeps a dual-PSU one on a wall outlet', () => {
    const nodes = [
      node('wall', 'power_outlet'),
      node('ups', 'ups'),
      node('single', 'server'),
      node('dual', 'server', { psu_count: 2 }),
    ];
    const edges = [power('ups', 0, 'single'), power('ups', 1, 'dual', 0), power('wall', 0, 'dual', 1)];
    const result = blastRadius(input(nodes, edges), 'ups');
    expect(sorted(result.down)).toEqual(['single', 'ups']);
  });

  it('puts a UPS on battery when its wall outlet fails, and keeps its devices up', () => {
    const nodes = [node('wall', 'power_outlet'), node('ups', 'ups'), node('server', 'server')];
    const edges = [power('wall', 0, 'ups'), power('ups', 0, 'server')];
    const result = blastRadius(input(nodes, edges), 'wall');
    expect(sorted(result.onBattery)).toEqual(['ups']);
    expect(sorted(result.down)).toEqual(['wall']);
  });

  it('takes down a PoE camera with its PoE switch', () => {
    const nodes = [
      node('router', 'router'),
      node('poe', 'switch', { poe_budget_w: 64 }),
      node('camera', 'device', { poe_powered: true }),
    ];
    const edges = [link('router', 'poe'), link('poe', 'camera')];
    const result = blastRadius(input(nodes, edges), 'poe');
    expect(sorted(result.down)).toEqual(['camera', 'poe']);
  });

  it('takes down an access point fed over its wireless uplink from a PoE switch', () => {
    const nodes = [
      node('router', 'router'),
      node('poe', 'switch', { poe_budget_w: 64 }),
      node('ap', 'access_point', { poe_powered: true }),
    ];
    const edges: Edge[] = [
      link('router', 'poe'),
      { id: 'w', source: 'poe', target: 'ap', data: { connection_type: 'wireless' } },
    ];
    expect(sorted(blastRadius(input(nodes, edges), 'poe').down)).toEqual(['ap', 'poe']);
  });
});

describe('blastRadius: DNS', () => {
  it('loses name resolution when the host of the only Pi-hole fails', () => {
    const nodes = [node('router', 'router'), node('nas', 'nas', undefined, [guest('pihole')])];
    const report = {
      zones: [{ services: [{ guest_id: 'pihole', host_id: 'nas', name: 'Pi-hole', ports: ['tcp/53', 'udp/53'] }] }],
    } as unknown as TrafficReport;
    const dns = dnsServersFrom(report);
    expect(dns).toEqual([{ guestId: 'pihole', hostId: 'nas', name: 'Pi-hole' }]);
    const result = blastRadius(input(nodes, [link('router', 'nas')], dns), 'nas');
    expect(result.dnsLost).toBe(true);
  });
});

describe('singlePointsOfFailure', () => {
  it('lists the router, then the core switch, and no leaf PC', () => {
    const nodes = [node('router', 'router'), node('core', 'switch')];
    const edges = [link('router', 'core')];
    for (let i = 0; i < 5; i++) {
      nodes.push(node(`host${i}`, 'pc'));
      edges.push(link('core', `host${i}`));
    }
    const spofs = singlePointsOfFailure(input(nodes, edges));
    expect(spofs.map(spof => spof.nodeId)).toEqual(['router', 'core']);
  });

  it('handles 1000 devices within 300 ms', () => {
    let seed = 42;
    const random = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
    const types: HardwareType[] = ['switch', 'server', 'pc', 'nas', 'access_point'];
    const nodes = [node('n0', 'router')];
    const edges: Edge[] = [];
    for (let i = 1; i < 1000; i++) {
      nodes.push(node(`n${i}`, types[Math.floor(random() * types.length)]));
      edges.push(link(`n${Math.floor(random() * i)}`, `n${i}`));
    }
    const start = performance.now();
    singlePointsOfFailure(input(nodes, edges));
    expect(performance.now() - start).toBeLessThan(300);
  });

  it('ranks exactly as one blastRadius per device would', () => {
    let seed = 7;
    const random = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
    // Every type here is a candidate, so the naive ranking needs no type filter.
    const types: HardwareType[] = ['switch', 'server', 'pc', 'nas', 'access_point', 'ups'];
    const nodes = [node('n0', 'router'), node('wall', 'power_outlet')];
    const edges: Edge[] = [];
    const upsIds: string[] = [];
    const wired: string[] = ['n0'];
    const pick = (list: string[]) => list[Math.floor(random() * list.length)];
    for (let i = 1; i < 200; i++) {
      const id = `n${i}`;
      const type = types[Math.floor(random() * types.length)];
      nodes.push(node(id, type, undefined, Array.from({ length: Math.floor(random() * 3) }, (_, g) => guest(`${id}-g${g}`))));
      if (type === 'ups') {
        edges.push(power('wall', i, id));
        upsIds.push(id);
        continue;
      }
      edges.push(link(pick(wired), id));
      wired.push(id);
      if (upsIds.length > 0 && random() < 0.4) edges.push(power(pick(upsIds), i, id));
    }
    // Loops, a second gateway, and hosts that reach a second network through a NIC that does not forward.
    for (let k = 0; k < 15; k++) edges.push(link(pick(wired), pick(wired)));
    nodes.push(node('fw', 'firewall'));
    edges.push(link(pick(wired), 'fw'));
    for (const host of nodes.filter(candidate => candidate.type === 'server').slice(0, 8)) {
      edges.push(link(host.id, pick(wired), 'nic-1'));
    }
    const built = input(nodes, edges, [{ guestId: 'n5-g0', hostId: 'n5', name: 'Pi-hole' }]);
    const naive = nodes
      .map(candidate => ({ nodeId: candidate.id, name: candidate.name, impact: blastRadius(built, candidate.id).impact }))
      .filter(entry => entry.impact >= 2)
      .sort((a, b) => b.impact - a.impact || a.name.localeCompare(b.name));
    expect(naive.length).toBeGreaterThan(10);
    expect(singlePointsOfFailure(built, Infinity).map(({ nodeId, impact }) => ({ nodeId, impact }))).toEqual(
      naive.map(({ nodeId, impact }) => ({ nodeId, impact })),
    );
  });
});
