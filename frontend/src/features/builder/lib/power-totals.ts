import type { HardwareNode } from '../../../types';

/** The draw of one node: its own power_draw plus that of its components, each times its quantity. */
export function nodePowerWatts(node: HardwareNode): number {
  let watts = Number(node.power_draw) || 0;
  for (const component of node.internal_components ?? []) {
    const quantity = Math.max(1, Math.trunc(Number(component.details?.inventory_quantity) || 1));
    watts += (Number(component.power_draw) || 0) * quantity;
  }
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
