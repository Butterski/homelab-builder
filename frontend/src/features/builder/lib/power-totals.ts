import type { HardwareNode } from '../../../types';

/**
 * The draw of one node: its own power_draw plus that of its components. A component
 * placed with a quantity already stores the draw of all its units.
 */
export function nodePowerWatts(node: HardwareNode): number {
  let watts = Number(node.power_draw) || 0;
  for (const component of node.internal_components ?? []) watts += Number(component.power_draw) || 0;
  return watts;
}

/** The draw of a whole build, in watts: every node and its components. */
export function buildPowerWatts(nodes: readonly HardwareNode[]): number {
  let watts = 0;
  for (const node of nodes) watts += nodePowerWatts(node);
  return watts;
}

/** The heat a draw gives off, in BTU per hour. */
export function heatBtuPerHour(watts: number): number {
  return Math.round(watts * 3.412);
}
