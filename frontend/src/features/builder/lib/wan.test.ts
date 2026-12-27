import type { Edge } from '@xyflow/react';
import { describe, expect, it } from 'vitest';
import type { HardwareNode, HardwareType } from '../../../types';
import { lineLabel, wanDevices } from './wan';

const node = (id: string, type: HardwareType, name = id): HardwareNode => ({ id, type, name, x: 0, y: 0 });
const cable = (source: string, target: string, kind = 'ethernet'): Edge => ({
  id: `${source}-${target}`,
  source,
  target,
  data: { connection_type: kind },
});
const names = (nodes: HardwareNode[]) => nodes.map(entry => entry.name);

describe('wanDevices', () => {
  it('lists the devices cabled to the Internet node, by name', () => {
    const nodes = [
      node('net', 'internet'),
      node('m2', 'modem', 'Modem B'),
      node('m1', 'modem', 'Modem A'),
      node('m3', 'modem', 'Spare modem'),
      node('r', 'router'),
    ];
    const edges = [cable('net', 'm2'), cable('net', 'm1'), cable('m1', 'r')];
    expect(names(wanDevices(nodes, edges))).toEqual(['Modem A', 'Modem B']);
  });

  it('ignores power cables to the Internet node', () => {
    const nodes = [node('net', 'internet'), node('m', 'modem')];
    expect(wanDevices(nodes, [cable('net', 'm', 'power')])).toEqual([]);
  });

  it('falls back to every modem without an Internet node', () => {
    const nodes = [node('r', 'router'), node('m2', 'modem', 'B'), node('m1', 'modem', 'A')];
    expect(names(wanDevices(nodes, []))).toEqual(['A', 'B']);
  });

  it('falls back to every router without a modem', () => {
    const nodes = [node('s', 'switch'), node('r2', 'router', 'Router 2'), node('r1', 'router', 'Router 1')];
    expect(names(wanDevices(nodes, []))).toEqual(['Router 1', 'Router 2']);
  });

  it('has no line in a build without gateways', () => {
    expect(wanDevices([node('s', 'switch')], [])).toEqual([]);
  });
});

describe('lineLabel', () => {
  it("names the line's speed and kind from the device end", () => {
    const internet = { type: 'internet' };
    expect(
      lineLabel(internet, { type: 'modem', details: { uplink_down_mbps: 300, uplink_up_mbps: 50, uplink_kind: 'fiber' } }),
    ).toBe('300/50 Mbps · Fiber');
    expect(lineLabel({ type: 'modem', details: { uplink_down_mbps: 100, uplink_up_mbps: 20 } }, internet)).toBe(
      '100/20 Mbps',
    );
    expect(lineLabel(internet, { type: 'modem', details: {} })).toBe('Internet line');
  });
});
