import { describe, expect, it } from 'vitest';
import type { Edge } from '@xyflow/react';
import type { HardwareNode, HardwareSpec, HardwareType } from '../../../types';
import { computeSites } from './sites';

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

  it('anchors on the first router by name without an Internet node', () => {
    const nodes = [node('fw', 'firewall'), node('r2', 'router'), node('r1', 'router')];
    const sites = computeSites(nodes, [cable('fw', 'r2'), cable('r2', 'r1')]);
    expect(sites.map(site => site.anchorId)).toEqual(['r1']);
  });
});
