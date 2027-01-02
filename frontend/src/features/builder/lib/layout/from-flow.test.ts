import type { Edge, Node } from '@xyflow/react';
import { describe, expect, it } from 'vitest';
import type { HardwareNode, HardwareType } from '../../../../types';
import { buildLayoutGraph, classicCardSize, estimateNodeSize, guessCardsAs, layoutGraphFromFlow } from './from-flow';
import { mountRect, rackBox, rackSpecOf } from '../rack/geometry';

function device(id: string, type: HardwareType, extra: Partial<HardwareNode> = {}): HardwareNode {
  return {
    id,
    type,
    name: id,
    x: 0,
    y: 0,
    details: {},
    vms: [],
    internal_components: [],
    ...extra,
  } as HardwareNode;
}

describe('the size of a card not measured yet', () => {
  it('is that of the cards this account draws', () => {
    const host = device('host', 'server_v2', { details: { cpu: 8, ram: 32 } });
    const panel = estimateNodeSize(host);
    guessCardsAs('classic');
    expect(estimateNodeSize(host)).toEqual(classicCardSize(host));
    guessCardsAs('panel');
    expect(estimateNodeSize(host)).toEqual(panel);
  });

  it('sizes a rack by its height in units', () => {
    const details = { rack_size: 12 };
    expect(estimateNodeSize(device('rack', 'rack', { details }))).toEqual(rackBox(rackSpecOf(details), ['front']));
  });

  it('widens a hub with many ports and a card that shows its guests', () => {
    const small = classicCardSize(device('sw', 'switch', { details: { ports: 8 } }));
    const large = classicCardSize(device('sw', 'switch', { details: { ports: 24 } }));
    expect(small.width).toBe(220);
    expect(large.width).toBe(24 * 16);

    const empty = classicCardSize(device('srv', 'server_v2'));
    const busy = classicCardSize(
      device('srv', 'server_v2', {
        vms: [
          { id: 'a', name: 'Jellyfin' },
          { id: 'b', name: 'Pi-hole' },
        ] as HardwareNode['vms'],
      }),
    );
    expect(busy.width).toBe(244);
    expect(busy.height).toBeGreaterThan(empty.height);
  });

  it('errs on the tall side: a bare switch is still a card', () => {
    expect(classicCardSize(device('sw', 'switch')).height).toBeGreaterThanOrEqual(60);
  });

  it('widens a power source with many sockets and leaves room for its load', () => {
    const pdu = classicCardSize(device('pdu', 'pdu', { details: { outlets: 24 } }));
    expect(pdu.width).toBe(24 * 16);
    expect(classicCardSize(device('ups', 'ups')).height).toBeGreaterThanOrEqual(58 + 24 + 52);
  });

  it('lists the services of a router without the parts of a compute host', () => {
    const router = classicCardSize(
      device('gw', 'router', {
        vms: [
          { id: 'a', name: 'WireGuard' },
          { id: 'b', name: 'adblock-fast' },
        ] as HardwareNode['vms'],
      }),
    );
    // Header, the address row and the guest list: no virtual network button, no drop hint.
    expect(router).toEqual({ width: 244, height: 240 });
  });

  it('leaves room for the address row of a device that has no address', () => {
    const bare = classicCardSize(device('sw', 'switch'));
    const unmanaged = classicCardSize(device('sw', 'switch', { details: { address_mode: 'none' } }));
    expect(unmanaged.height).toBeGreaterThan(bare.height);
  });
});

describe('buildLayoutGraph', () => {
  it('uses what was measured and says when it had to guess', () => {
    const graph = buildLayoutGraph(
      [
        { hardware: device('seen', 'pc'), x: 10, y: 20, measured: { width: 231, height: 187 } },
        { hardware: device('new', 'pc'), x: 0, y: 0 },
        // What was measured for a rack can be older than its size setting.
        {
          hardware: device('rack', 'rack', { details: { rack_size: 6 } }),
          x: 0,
          y: 0,
          measured: { width: 280, height: 2208 },
        },
      ],
      [],
    );
    const byId = Object.fromEntries(graph.nodes.map(node => [node.id, node]));
    expect(byId.seen).toMatchObject({ x: 10, y: 20, width: 231, height: 187, estimated: false });
    expect(byId.new.estimated).toBe(true);
    expect(byId.rack).toMatchObject({ ...rackBox(rackSpecOf({ rack_size: 6 }), ['front']), estimated: false });
  });

  it('draws a rack with its rear when a device is mounted there, and every device as its panel', () => {
    const rack = { rack_size: 12 };
    const front = { rack_position: 2, rack_units: 1, ports: 24 };
    const rear = { rack_position: 4, rack_face: 'rear', rack_half: 'right' } as const;
    const graph = buildLayoutGraph(
      [
        { hardware: device('rack', 'rack', { details: rack }), x: 100, y: 50 },
        // What was measured for a panel does not count: the mount says where it is.
        { hardware: device('sw', 'switch', { details: front, parent_id: 'rack' }), x: 0, y: 0, parentId: 'rack', measured: { width: 768, height: 120 } },
        { hardware: device('pi', 'sbc', { details: rear, parent_id: 'rack' }), x: 0, y: 0, parentId: 'rack' },
        // No unit yet: it takes the first free one from the top.
        { hardware: device('nas', 'nas', { details: {}, parent_id: 'rack' }), x: 0, y: 0, parentId: 'rack' },
      ],
      [],
    );
    const byId = Object.fromEntries(graph.nodes.map(node => [node.id, node]));
    const spec = rackSpecOf(rack);
    const faces = ['front', 'rear'] as const;
    expect(byId.rack).toMatchObject({ x: 100, y: 50, ...rackBox(spec, faces), rack: { faces } });
    expect(byId.sw).toMatchObject({ ...mountRect(spec, faces, { slot: 2, units: 1, face: 'front', half: null, depth: 'half', side: null }), estimated: false });
    expect(byId.sw.panel?.handles.filter(handle => handle.side === 'bottom')).toHaveLength(24);
    expect(byId.pi).toMatchObject(mountRect(spec, faces, { slot: 4, units: 1, face: 'rear', half: 'right', depth: 'half', side: null })!);
    expect(byId.nas.panel?.mount).toMatchObject({ slot: 0, face: 'front' });
    expect(byId.sw.width).toBeLessThan(byId.rack.width);
  });

  it('reads the medium of every cable and the power handles of every card', () => {
    const cards = ['router', 'ups', 'server', 'laptop', 'site'].map((id, index) => ({
      hardware: device(id, (['router', 'ups', 'server_v2', 'pc', 'vps'] as HardwareType[])[index]),
      x: 0,
      y: 0,
    }));
    const graph = buildLayoutGraph(cards, [
      { id: 'a', source: 'router', target: 'server', sourceHandle: 'eth0', targetHandle: 'target-0', type: 'ethernet' },
      { id: 'b', source: 'ups', target: 'server', sourceHandle: 'pwr-out-0', targetHandle: 'pwr-in-0', type: 'power' },
      { id: 'c', source: 'router', target: 'laptop', sourceHandle: 'eth1', targetHandle: 'target-0', type: 'wireless' },
      { id: 'd', source: 'router', target: 'site', type: 'vpn' },
      { id: 'e', source: 'router', target: 'gone', type: 'ethernet' },
    ]);
    expect(graph.edges.map(edge => [edge.id, edge.medium])).toEqual([
      ['a', 'ethernet'],
      ['b', 'power'],
      ['c', 'wireless'],
      ['d', 'vpn'],
    ]);
    // A cable saved without handles runs from a port to the handle on top.
    expect(graph.edges[3]).toMatchObject({ sourceHandle: 'eth0', targetHandle: 'target-0' });
    const byId = Object.fromEntries(graph.nodes.map(node => [node.id, node]));
    expect(byId.ups).toMatchObject({ powerInputs: 1, powerOutputs: 6, networkPorts: false });
    expect(byId.server).toMatchObject({ powerInputs: 1, powerOutputs: 0, networkPorts: true });
  });

  it('marks the devices whose branch the canvas outlines', () => {
    const graph = buildLayoutGraph(
      [
        { hardware: device('plain', 'router'), x: 0, y: 0 },
        { hardware: device('nat', 'router', { details: { nat_enabled: true } }), x: 0, y: 0 },
        { hardware: device('fw', 'firewall'), x: 0, y: 0 },
        {
          hardware: device('gw', 'server_v2', { details: { dhcp_enabled: true, routing_enabled: true } }),
          x: 0,
          y: 0,
        },
      ],
      [],
    );
    expect(Object.fromEntries(graph.nodes.map(node => [node.id, node.zoneRoot]))).toEqual({
      plain: false,
      nat: true,
      fw: true,
      gw: true,
    });
  });

  it('gives a hub one port anchor per port and any other device a single one', () => {
    const graph = buildLayoutGraph(
      [
        { hardware: device('sw', 'switch', { details: { ports: 16 } }), x: 0, y: 0 },
        { hardware: device('nas', 'nas'), x: 0, y: 0 },
      ],
      [],
    );
    expect(graph.nodes[0]).toMatchObject({ ports: 16, spreadPorts: true });
    expect(graph.nodes[1]).toMatchObject({ ports: 1, spreadPorts: false });
  });
});

describe('layoutGraphFromFlow', () => {
  it('takes positions and sizes from the canvas, and devices from the device list', () => {
    const nodes: Node[] = [
      { id: 'rack', type: 'rack', position: { x: 400, y: 80 }, data: {} },
      {
        id: 'srv',
        type: 'hardware',
        position: { x: 28, y: 40 },
        parentId: 'rack',
        measured: { width: 220, height: 80 },
        data: {},
      },
      { id: 'pc', type: 'hardware', position: { x: 900, y: 300 }, data: {} },
      // Zone outlines and anything else on the canvas are not devices.
      { id: 'network-zone-nat-1', type: 'networkZone', position: { x: 0, y: 0 }, data: {} },
      { id: 'orphan', type: 'hardware', position: { x: 0, y: 0 }, data: {} },
    ];
    const edges: Edge[] = [
      {
        id: 'e1',
        source: 'srv',
        target: 'pc',
        sourceHandle: 'eth0',
        targetHandle: 'target-0',
        data: { connection_type: 'wireless' },
      },
    ];
    // The device list still has the position from before the last drag.
    const hardware = [
      device('rack', 'rack', { details: { rack_size: 6 } }),
      device('srv', 'server_v2', { parent_id: 'rack' }),
      device('pc', 'pc', { x: 1, y: 2 }),
    ];

    const graph = layoutGraphFromFlow(nodes, edges, hardware);

    expect(graph.nodes.map(node => node.id)).toEqual(['rack', 'srv', 'pc']);
    // A device in a rack is where its mount says; without a unit it takes the first free one.
    const placed = mountRect(rackSpecOf({ rack_size: 6 }), ['front'], { slot: 0, units: 2, face: 'front', half: null, depth: 'full', side: null })!;
    expect(graph.nodes[1]).toMatchObject({ parentId: 'rack', x: placed.x, y: placed.y, width: placed.width, estimated: false });
    expect(graph.nodes[2]).toMatchObject({ x: 900, y: 300, estimated: true });
    expect(graph.edges).toEqual([
      { id: 'e1', source: 'srv', target: 'pc', sourceHandle: 'eth0', targetHandle: 'target-0', medium: 'wireless' },
    ]);
  });
});
