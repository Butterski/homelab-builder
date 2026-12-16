import { INTERNET, type TrafficCell, type TrafficRule, type TrafficZone } from '../api/traffic';
import { normalizePorts } from './ports';

/** The key of one ordered pair of zones in the maps of the matrix. */
export const pairKey = (from: string, to: string) => `${from}\u0000${to}`;

/**
 * The matrix for the rules on the canvas now, worked out as the server does
 * (TrafficReportFor in services/traffic.go), so an edit shows before the next
 * save. Every ordered pair of distinct zones, in zone order. Without a rule an
 * internal zone reaches the Internet and nothing else, and the Internet reaches
 * nothing; a rule whose zones are gone is ignored.
 */
export function computeCells(
  zones: readonly TrafficZone[],
  rules: readonly TrafficRule[],
): TrafficCell[] {
  const known = new Set(zones.map(zone => zone.id));
  const ruleByPair = new Map<string, TrafficRule>();
  for (const rule of rules) {
    if (known.has(rule.from) && known.has(rule.to)) ruleByPair.set(pairKey(rule.from, rule.to), rule);
  }
  const cells: TrafficCell[] = [];
  for (const from of zones) {
    for (const to of zones) {
      if (from.id === to.id) continue;
      const rule = ruleByPair.get(pairKey(from.id, to.id));
      if (!rule) {
        cells.push({
          from: from.id,
          to: to.id,
          allowed: to.id === INTERNET ? 'all' : 'none',
          ports: [],
          source: 'default',
        });
        continue;
      }
      const cell: TrafficCell = { from: from.id, to: to.id, allowed: 'none', ports: [], source: 'rule' };
      if (rule.action === 'allow') {
        if (rule.ports.length === 1 && rule.ports[0].trim().toLowerCase() === 'any') {
          cell.allowed = 'all';
        } else {
          cell.allowed = 'ports';
          cell.ports = normalizePorts(rule.ports);
        }
      }
      cells.push(cell);
    }
  }
  return cells;
}
