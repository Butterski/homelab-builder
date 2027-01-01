import { describe, expect, it } from 'vitest';
import type { Edge } from '@xyflow/react';
import type { HardwareNode, HardwareSpec, HardwareType } from '../../../types';
import { computeSites, sitesToOutline } from './sites';

const node = (id: string, type: HardwareType, details?: HardwareSpec): HardwareNode => ({
  id,
  type,
  name: id,
  x: 0,
  y: 0,
  details,
});
const cable = (source: string, target: string, connection_type = 'ethernet'): Edge => ({
  id: `${source}-${target}`,
  source,
  target,
  data: { connection_type },
});

const edges = [
  cable('internet', 'router-a'),
  cable('internet', 'router-b'),
  cable('router-a', 'switch-a'),
  cable('router-b', 'switch-b'),
  cable('router-a', 'router-b', 'vpn'),
];

describe('computeSites', () => {
  it('makes one site per router behind the Internet node, numbered by anchor name', () => {
    const nodes = [
      node('internet', 'internet'),
      node('router-b', 'router'),
      node('router-a', 'router'),
      node('switch-a', 'switch'),
      node('switch-b', 'switch'),
      node('lonely-pc', 'pc'),
    ];
    expect(computeSites(nodes, edges)).toEqual([
      { id: 'router-a', anchorId: 'router-a', name: 'Site 1', nodeIds: ['router-a', 'switch-a'] },
      { id: 'router-b', anchorId: 'router-b', name: 'Site 2', nodeIds: ['router-b', 'switch-b'] },
    ]);
  });

  it('names a site by the site_name of its anchor', () => {
    const nodes = [
      node('internet', 'internet'),
      node('router-a', 'router', { site_name: ' Home ' }),
      node('router-b', 'router', { site_name: 'Cabin' }),
      node('switch-a', 'switch'),
      node('switch-b', 'switch'),
    ];
    expect(computeSites(nodes, edges).map(site => site.name)).toEqual(['Home', 'Cabin']);
  });

  it('anchors on the device cabled to the Internet node before a router', () => {
    const nodes = [node('internet', 'internet'), node('modem', 'modem'), node('a-router', 'router')];
    const sites = computeSites(nodes, [cable('internet', 'modem'), cable('modem', 'a-router')]);
    expect(sites.map(site => site.anchorId)).toEqual(['modem']);
  });

  it('counts a rack and what is in it as one site, cabled or not', () => {
    const nodes = [
      node('rack', 'rack'),
      { ...node('server-2', 'server_v2'), parent_id: 'rack' },
      { ...node('server-1', 'server_v2'), parent_id: 'rack' },
      node('elsewhere', 'server_v2'),
    ];
    expect(computeSites(nodes, [])).toEqual([
      { id: 'elsewhere', anchorId: 'elsewhere', name: 'Site 1', nodeIds: ['elsewhere'] },
      { id: 'server-1', anchorId: 'server-1', name: 'Site 2', nodeIds: ['rack', 'server-1', 'server-2'] },
    ]);
  });

  it('anchors on the first router by name without an Internet node', () => {
    const nodes = [node('fw', 'firewall'), node('r2', 'router'), node('r1', 'router')];
    const sites = computeSites(nodes, [cable('fw', 'r2'), cable('r2', 'r1')]);
    expect(sites.map(site => site.anchorId)).toEqual(['r1']);
  });
});

describe('sitesToOutline', () => {
  const twoSites = [
    node('internet', 'internet'),
    node('router-a', 'router'),
    node('router-b', 'router'),
    node('switch-a', 'switch'),
    node('switch-b', 'switch'),
  ];

  it('gives back the same sites while devices only move, and works them out again when one is renamed', () => {
    const first = sitesToOutline(twoSites, edges);
    expect(first.map(site => site.name)).toEqual(['Site 1', 'Site 2']);
    // 120 frames of a drag: new arrays of devices at new places, the same cables.
    for (let frame = 1; frame <= 120; frame++) {
      const moved = twoSites.map(device => (device.id === 'switch-a' ? { ...device, x: frame, y: frame } : device));
      expect(sitesToOutline(moved, edges)).toBe(first);
    }
    const renamed = twoSites.map(device =>
      device.id === 'router-b' ? { ...device, details: { site_name: 'Cabin' } } : device,
    );
    expect(sitesToOutline(renamed, edges).map(site => site.name)).toEqual(['Site 1', 'Cabin']);
  });

  it('joins two sites when their routers are mounted in one rack, with the same cables', () => {
    const nodes = [...twoSites, node('rack', 'rack')];
    expect(sitesToOutline(nodes, edges)).toHaveLength(2);
    const racked = nodes.map(device =>
      device.id === 'router-a' || device.id === 'router-b' ? { ...device, parent_id: 'rack' } : device,
    );
    expect(sitesToOutline(racked, edges)).toEqual([]);
    expect(computeSites(racked, edges).map(site => site.nodeIds)).toEqual([
      ['rack', 'router-a', 'router-b', 'switch-a', 'switch-b'],
    ]);
  });

  it('outlines nothing with one site', () => {
    const oneSite = [node('router-a', 'router'), node('switch-a', 'switch')];
    expect(sitesToOutline(oneSite, [cable('router-a', 'switch-a')])).toEqual([]);
  });
});
