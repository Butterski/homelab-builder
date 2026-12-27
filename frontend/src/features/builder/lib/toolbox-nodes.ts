import type { HardwareNode, HardwareType } from '../../../types';
import { randomUUID } from '../../../lib/uuid';
import { withFreshChildIds } from './hardware-instance';

/** Every device type the toolbox, a catalog favorite or a CSV import may place. */
export const VALID_HARDWARE_TYPES = new Set<string>([
  'router',
  'switch',
  'nas',
  'server',
  'server_v2',
  'firewall',
  'vps',
  'pc',
  'access_point',
  'disk',
  'gpu',
  'cpu',
  'hba',
  'pcie',
  'ups',
  'pdu',
  'power_outlet',
  'sbc',
  'minipc',
  'iot',
  'modem',
  'rack',
  'console',
  'lan_table',
  'device',
]);

/** A new device of a toolbox tile or preset, with fresh ids, at a position. */
export function newToolNode(
  nodeType: HardwareType,
  rawData: object,
  position: { x: number; y: number },
): HardwareNode {
  const data = rawData as Partial<HardwareNode>;
  return withFreshChildIds({
    id: randomUUID(),
    type: nodeType,
    name: data.name || (nodeType === 'internet' ? 'Internet' : 'New ' + nodeType.replace('_', ' ')),
    x: position.x,
    y: position.y,
    details: data.details || {},
    internal_components: data.internal_components || [],
    vms: data.vms || [],
    power_draw: data.power_draw,
  });
}
