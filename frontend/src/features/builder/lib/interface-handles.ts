import type { HardwareType } from '../../../types';
import { POWER_IN_PREFIX, POWER_OUT_PREFIX, powerHandleIndex } from './power-ports';

// The handles of a host's extra network interfaces and what every handle is
// called, as the canvas, its layout and its connection rules need them. A
// leaf: these rules ride in the script every page loads, the rest of
// host-interfaces.ts does not.

export const MULTI_NIC_TYPES: ReadonlySet<HardwareType> = new Set<HardwareType>([
  'server',
  'server_v2',
  'nas',
  'pc',
  'minipc',
  'sbc',
]);

/** Whether a handle is a host's extra NIC (`nic-N`) or its BMC port. */
export function isSecondaryHandle(handle?: string | null): boolean {
  return !!handle && (handle === 'bmc' || /^nic-\d+$/.test(handle));
}

/** Where a top handle sits, in percent of the card width. */
export function topHandleLeft(handle: string): number {
  if (handle === 'bmc') return 8;
  const match = /^nic-(\d+)$/.exec(handle);
  if (match) return 10 + 10 * Number(match[1]);
  return 50;
}

/** The 1-based NIC number of `target-0` or `nic-N`; 0 for anything else. */
export function nicNumber(handle: string): number {
  if (handle === 'target-0') return 1;
  const match = /^nic-(\d+)$/.exec(handle);
  return match ? Number(match[1]) + 1 : 0;
}

/** A human name of an interface handle. */
export function interfaceName(handle: string): string {
  return handle === 'bmc' ? 'BMC' : `NIC ${nicNumber(handle)}`;
}

/** What a handle of a device of `type` is called: "eth5", "uplink", "NIC 2", "BMC", "PSU 1", "socket 3". */
export function handleName(type: HardwareType | string, handle: string): string {
  if (handle.startsWith(POWER_IN_PREFIX)) return `PSU ${powerHandleIndex(handle, POWER_IN_PREFIX) + 1}`;
  if (handle.startsWith(POWER_OUT_PREFIX)) return `socket ${powerHandleIndex(handle, POWER_OUT_PREFIX) + 1}`;
  if (handle === 'target-0') return MULTI_NIC_TYPES.has(type as HardwareType) ? 'NIC 1' : 'uplink';
  return isSecondaryHandle(handle) ? interfaceName(handle) : handle;
}
