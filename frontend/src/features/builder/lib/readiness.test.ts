import { describe, expect, it } from 'vitest';
import type { Edge } from '@xyflow/react';
import type { HardwareNode, HardwareNodeValidationIssue } from '../../../types';
import type { Spof } from './resilience/blast-radius';
import { computeReadinessReport, type ReadinessInput, type ReadinessReport } from './readiness';

const node = (id: string, type: HardwareNode['type']): HardwareNode =>
  ({ id, type, name: id, x: 0, y: 0, ip: '192.168.1.10', details: {} }) as HardwareNode;

const cable = (source: string, target: string): Edge => ({
  id: `${source}-${target}`,
  source,
  target,
  data: { connection_type: 'ethernet' },
});

const plug = (device: string, socket: number): Edge => ({
  id: `ups-${device}`,
  source: 'ups',
  sourceHandle: `pwr-out-${socket}`,
  target: device,
  targetHandle: 'pwr-in-0',
  data: { connection_type: 'power' },
});

const nodes = [node('router', 'router'), node('switch', 'switch'), node('server', 'server'), node('ups', 'ups')];
const network = [cable('router', 'switch'), cable('switch', 'server')];

const input = (over: Partial<ReadinessInput> = {}): ReadinessInput => ({
  hardwareNodes: nodes,
  edges: network,
  validationIssues: [],
  spofs: [],
  backups: null,
  ...over,
});

const section = (report: ReadinessReport, id: string) =>
  report.sections.find(s => s.id === id)!;

const spof = (nodeId: string): Spof =>
  ({ nodeId, name: nodeId, impact: 3, result: {} }) as unknown as Spof;

describe('computeReadinessReport', () => {
  it('counts a UPS with no power cables as protecting nothing', () => {
    const report = computeReadinessReport(input());
    expect(section(report, 'power').message).toBe('0 of 3 devices have a power cable; 0 are on a UPS.');
  });

  it('counts devices cabled to the UPS as fed and protected', () => {
    const report = computeReadinessReport(
      input({ edges: [...network, plug('router', 0), plug('switch', 1), plug('server', 2)] }),
    );
    expect(section(report, 'power').message).toBe('3 of 3 devices have a power cable; 3 are on a UPS.');
  });

  it('feeds an access point over its wireless uplink to a PoE switch', () => {
    const poe = { ...node('switch', 'switch'), details: { poe_budget_w: 64 } } as HardwareNode;
    const ap = { ...node('ap', 'access_point'), details: { poe_powered: true } } as HardwareNode;
    const report = computeReadinessReport(
      input({
        hardwareNodes: [node('router', 'router'), poe, ap, node('ups', 'ups')],
        edges: [
          cable('router', 'switch'),
          { id: 'w', source: 'switch', sourceHandle: 'eth1', target: 'ap', data: { connection_type: 'wireless' } },
          plug('router', 0),
          plug('switch', 1),
        ],
      }),
    );
    expect(section(report, 'power').message).toBe('3 of 3 devices have a power cable; 3 are on a UPS.');
  });

  it('counts no PoE feed from a port that supplies none', () => {
    const poe = (port: 'off' | 'at') =>
      ({ ...node('switch', 'switch'), details: { poe_budget_w: 64, port_config: { eth1: { poe: port } } } }) as HardwareNode;
    const camera = { ...node('camera', 'device'), details: { poe_powered: true } } as HardwareNode;
    const build = (port: 'off' | 'at') =>
      input({
        hardwareNodes: [node('router', 'router'), poe(port), camera, node('ups', 'ups')],
        edges: [
          cable('router', 'switch'),
          { id: 'c', source: 'switch', sourceHandle: 'eth1', target: 'camera', data: { connection_type: 'ethernet' } },
          plug('router', 0),
          plug('switch', 1),
        ],
      });
    expect(section(computeReadinessReport(build('off')), 'power').message).toBe(
      '2 of 3 devices have a power cable; 2 are on a UPS.',
    );
    expect(section(computeReadinessReport(build('at')), 'power').message).toBe(
      '3 of 3 devices have a power cable; 3 are on a UPS.',
    );
  });

  it('leaves power and backups out in simple mode', () => {
    const issues: HardwareNodeValidationIssue[] = [
      { node_id: 'server', message: 'Server is overloaded', type: 'warning', code: 'power_overloaded' },
      { node_id: 'server', message: 'Server holds data and no backup job covers it.', type: 'warning', code: 'backup_missing' },
    ];
    const full = computeReadinessReport(input({ validationIssues: issues }));
    const simple = computeReadinessReport(input({ validationIssues: issues, simple: true }));
    expect(simple.sections.map(s => s.id)).not.toContain('power');
    expect(section(simple, 'resilience').score - section(full, 'resilience').score).toBe(25);
    expect(section(simple, 'resilience').message).toBe('0 single points of failure.');
    expect(simple.actions.map(a => a.label)).toEqual([
      'Generate configs and export the diagram for the deployment runbook.',
    ]);
    expect(full.actions.map(a => a.label)).toContain('Plug the core devices into a UPS.');
  });

  it('subtracts nothing for backups it could not check', () => {
    const failed = computeReadinessReport(input({ backups: 'failed' }));
    const unplanned = computeReadinessReport(input());
    expect(section(failed, 'resilience').message).toBe('0 single points of failure; backups could not be checked.');
    expect(section(failed, 'resilience').score - section(unplanned, 'resilience').score).toBe(25);
    expect(section(failed, 'resilience').score).toBe(100);
  });

  it('lowers resilience by 12 per single point of failure', () => {
    const base = section(computeReadinessReport(input()), 'resilience').score;
    const withSpofs = section(computeReadinessReport(input({ spofs: [spof('router'), spof('switch')] })), 'resilience').score;
    expect(base - withSpofs).toBe(24);
  });

  it('puts an error issue first, pointing at its device', () => {
    const issues: HardwareNodeValidationIssue[] = [
      { node_id: 'server', message: 'Server is overloaded', type: 'warning', code: 'power_overloaded' },
      { node_id: 'switch', message: 'Two devices share 192.168.1.10', type: 'error', code: 'address_conflict' },
    ];
    const report = computeReadinessReport(input({ validationIssues: issues }));
    expect(report.actions[0]).toEqual({ label: 'Two devices share 192.168.1.10', tone: 'critical', nodeId: 'switch' });
  });

  it('no longer asks to reassign addresses', () => {
    const issues: HardwareNodeValidationIssue[] = [
      { node_id: 'switch', message: 'Conflict', type: 'error', code: 'address_conflict' },
    ];
    const report = computeReadinessReport(
      input({ hardwareNodes: nodes.map(n => ({ ...n, ip: '' })), validationIssues: issues }),
    );
    expect(report.actions.some(action => action.label.includes('Reassign'))).toBe(false);
  });
});
