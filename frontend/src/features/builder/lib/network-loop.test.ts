import { describe, expect, it } from 'vitest';
import type { HardwareNode, HardwareType } from '../../../types';
import { networkHasLoop } from './network-loop';

const node = (id: string, type: HardwareType): HardwareNode => ({ id, type, name: id, x: 0, y: 0 });
const cable = (source: string, target: string, type = 'ethernet') => ({
  source,
  target,
  sourceHandle: 'eth0',
  targetHandle: 'target-0',
  data: { connection_type: type },
});

describe('networkHasLoop', () => {
  const nodes = [node('net', 'internet'), node('m1', 'modem'), node('m2', 'modem'), node('r', 'router'), node('r2', 'router')];

  it('sees no loop in two lines meeting at the Internet', () => {
    expect(networkHasLoop(nodes, [cable('net', 'm1'), cable('net', 'm2'), cable('m1', 'r'), cable('m2', 'r')])).toBe(false);
  });

  it('sees no loop in a VPN between two sites', () => {
    expect(networkHasLoop(nodes, [cable('net', 'r'), cable('net', 'r2'), cable('r', 'r2', 'vpn')])).toBe(false);
  });

  it('still finds a loop inside the LAN', () => {
    expect(networkHasLoop(nodes, [cable('m1', 'r'), cable('r', 'r2'), cable('r2', 'm1')])).toBe(true);
  });
});
