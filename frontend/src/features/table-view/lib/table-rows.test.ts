import { describe, expect, it } from 'vitest';
import type { Edge } from '@xyflow/react';
import type { HardwareNode } from '@/types';
import { cableRows, deviceRows, interfaceRows } from './table-rows';

const node = (id: string, type: HardwareNode['type'], details: HardwareNode['details'] = {}): HardwareNode => ({
  id,
  type,
  name: id,
  x: 0,
  y: 0,
  details,
});
const cable = (id: string, source: string, sourceHandle: string, target: string, targetHandle: string, type = 'ethernet'): Edge => ({
  id,
  source,
  sourceHandle,
  target,
  targetHandle,
  data: { connection_type: type, speed: '1 GbE' },
});

const sw = node('sw', 'switch', { ports: 4, port_config: { eth2: { untagged_vlan: 20, tagged_vlans: [30] } } });
const host = node('nas', 'nas', { nic_count: 2 });
const ups = node('ups', 'ups', { outlets: 2 });

describe('table rows', () => {
  it("lists a host's second NIC with its switch as peer and that port's VLANs", () => {
    const rows = interfaceRows([sw, host], [cable('c1', 'sw', 'eth2', 'nas', 'nic-1')]);
    const nic = rows.find(row => row.nodeId === 'nas' && row.kind === 'nic');
    expect(nic).toMatchObject({ port: 'NIC 2', peer: 'sw', peerPort: 'eth2', vlans: '20, 30', speed: '1 GbE' });
    expect(rows.find(row => row.nodeId === 'sw' && row.port === 'eth2')?.vlans).toBe('20, 30');
  });

  it('numbers parallel cables between one pair', () => {
    const rows = cableRows(
      [sw, host],
      [cable('c1', 'sw', 'eth0', 'nas', 'target-0'), cable('c2', 'sw', 'eth1', 'nas', 'nic-1')],
    );
    expect(rows.map(row => row.key)).toEqual(['cable:nas:sw', 'cable:nas:sw#2']);
    expect(rows[1].edgeId).toBe('c2');
  });

  it('gives power handles rows of their own', () => {
    const rows = interfaceRows([ups, host], [cable('p1', 'ups', 'pwr-out-1', 'nas', 'pwr-in-0', 'power')]);
    const inlet = rows.find(row => row.nodeId === 'nas' && row.kind === 'power-in');
    expect(inlet).toMatchObject({ port: 'Power in 1', peer: 'ups', peerPort: 'Socket 2', speed: '' });
    expect(rows.filter(row => row.nodeId === 'ups' && row.kind === 'power-out')).toHaveLength(2);
    expect(cableRows([ups, host], [cable('p1', 'ups', 'pwr-out-1', 'nas', 'pwr-in-0', 'power')])[0].type).toBe('power');
  });

  it("shows a router's WAN address on its uplink, not its LAN address", () => {
    const router: HardwareNode = { ...node('r', 'router', { wan_ip: '203.0.113.7' }), ip: '192.168.1.1' };
    const uplink = interfaceRows([router], []).find(row => row.nodeId === 'r' && row.kind === 'uplink');
    expect(uplink?.address).toBe('203.0.113.7');
    const unknown = interfaceRows([{ ...router, details: {} }], []).find(row => row.kind === 'uplink');
    expect(unknown?.address).toBe('');
  });

  it('says where a mounted device sits in its rack, as the rails number it', () => {
    const rack = { ...node('rack', 'rack', { rack_size: 24 }), name: 'Main rack' };
    const mounted = (id: string, type: HardwareNode['type'], details: HardwareNode['details']) => ({
      ...node(id, type, details),
      parent_id: 'rack',
    });
    const rows = deviceRows(
      [
        rack,
        mounted('srv', 'server', { rack_position: 11, rack_units: 2 }),
        mounted('back', 'switch', { rack_position: 0, rack_face: 'rear' }),
        mounted('pi', 'sbc', { rack_position: 3, rack_half: 'right' }),
        mounted('pdu', 'pdu', { rack_mount: 'side', rack_side: 'left', rack_position: 0, rack_units: 24 }),
        mounted('ups', 'ups', {}),
      ],
      [],
    );
    expect(Object.fromEntries(rows.map(row => [row.id, row.rack]))).toEqual({
      rack: '',
      srv: 'Main rack · U12–U13',
      back: 'Main rack · U24 · rear',
      pi: 'Main rack · U21 · right half',
      pdu: 'Main rack · side',
      ups: 'Main rack · U1–U2',
    });
  });

  it('numbers a classic rack from the top, as its rail does', () => {
    const rack = { ...node('old', 'rack', { rack_size: 12, rack_style: 'classic' }), name: 'Old rack' };
    const rows = deviceRows(
      [
        rack,
        // Keys only a rack drawn to scale knows say nothing in a classic rack.
        { ...node('srv', 'server', { rack_position: 2, rack_face: 'rear', rack_half: 'left' }), parent_id: 'old' },
        // No row stored: its card stands in the second row; a UPS of old takes 4U.
        { ...node('ups', 'ups', {}), parent_id: 'old', y: 40 + 90 },
      ],
      [],
    );
    expect(Object.fromEntries(rows.map(row => [row.id, row.rack]))).toEqual({
      old: '',
      srv: 'Old rack · U3–U4',
      ups: 'Old rack · U2–U5',
    });
  });
});
