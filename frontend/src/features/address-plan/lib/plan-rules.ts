import type { AddressReservation, NetworkPlan, RoleRange } from '@/types';
import { ipToNumber, isUsable, numberToIp, type Subnet } from './ipv4';

// The limits of a network plan. The server refuses a save that breaks them
// (backend save validation); the form checks them first so the owner sees why.

export const MAX_OFFSET = 65534;
export const MAX_HOST_BLOCK = 256;
export const MAX_RESERVATIONS = 256;
export const MAX_LABEL = 64;

/** A role range as typed: an empty end is open-ended. */
export interface RangeDraft {
  start: string;
  end: string;
}

export interface LayoutDraft {
  ranges: Record<string, RangeDraft>;
  hostStart: string;
  hostBlock: string;
}

export type LayoutValue = Pick<NetworkPlan, 'ranges' | 'host_start' | 'host_block'>;

/** A whole number typed in a field, or null for anything else. */
function wholeNumber(text: string): number | null {
  return /^\d+$/.test(text.trim()) ? Number(text.trim()) : null;
}

function offsetError(offset: number, subnet: Subnet | null): string | null {
  if (subnet && !isUsable(subnet, subnet.network + offset)) return 'Outside the subnet';
  return null;
}

/**
 * The role ranges, host start and host block of a form, or the errors keyed by
 * device type, `host_start` and `host_block`. Empty fields keep the default.
 */
export function readLayout(
  draft: LayoutDraft,
  subnet: Subnet | null,
): { value: LayoutValue; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const ranges: Record<string, RoleRange> = {};

  for (const [type, range] of Object.entries(draft.ranges)) {
    const startText = range.start.trim();
    const endText = range.end.trim();
    if (!startText && !endText) continue;
    const start = wholeNumber(startText);
    if (start === null || start < 1 || start > MAX_OFFSET) {
      errors[type] = `Start is 1 to ${MAX_OFFSET}`;
      continue;
    }
    const end = endText ? wholeNumber(endText) : 0;
    if (end === null || (end !== 0 && (end < start || end > MAX_OFFSET))) {
      errors[type] = `End is empty, or ${start} to ${MAX_OFFSET}`;
      continue;
    }
    const outside = offsetError(start, subnet) ?? (end === 0 ? null : offsetError(end, subnet));
    if (outside) {
      errors[type] = outside;
      continue;
    }
    ranges[type] = { start, end };
  }

  const value: LayoutValue = {};
  if (Object.keys(ranges).length > 0) value.ranges = ranges;

  if (draft.hostStart.trim()) {
    const hostStart = wholeNumber(draft.hostStart);
    if (hostStart === null || hostStart < 1 || hostStart > MAX_OFFSET) {
      errors.host_start = `Hosts start at 1 to ${MAX_OFFSET}`;
    } else {
      const outside = offsetError(hostStart, subnet);
      if (outside) errors.host_start = outside;
      else value.host_start = hostStart;
    }
  }

  if (draft.hostBlock.trim()) {
    const hostBlock = wholeNumber(draft.hostBlock);
    if (hostBlock === null || hostBlock < 1 || hostBlock > MAX_HOST_BLOCK) {
      errors.host_block = `A block is 1 to ${MAX_HOST_BLOCK} addresses`;
    } else {
      value.host_block = hostBlock;
    }
  }

  return { value, errors };
}

/** Whether an address lies inside a pool of the network. */
function inPool(ip: number, pool: { start: string; end: string } | null | undefined): boolean {
  if (!pool) return false;
  const start = ipToNumber(pool.start);
  const end = ipToNumber(pool.end);
  return start !== null && end !== null && ip >= start && ip <= end;
}

/**
 * The owner's DHCP range, or the reason it is refused. Both fields empty give
 * back the computed pool (no range of the owner's).
 */
export function readDhcpRange(
  startText: string,
  endText: string,
  subnet: Subnet | null,
  gateway: string,
): { value: Pick<NetworkPlan, 'dhcp_start' | 'dhcp_end'> } | { error: string } {
  const startTrimmed = startText.trim();
  const endTrimmed = endText.trim();
  if (!startTrimmed && !endTrimmed) return { value: {} };
  if (!startTrimmed || !endTrimmed) return { error: 'Type both the first and the last address' };
  const start = ipToNumber(startTrimmed);
  const end = ipToNumber(endTrimmed);
  if (start === null || end === null) return { error: 'Type IPv4 addresses, such as 192.168.1.50' };
  if (!subnet) return { error: 'The network has no subnet yet' };
  if (!isUsable(subnet, start) || !isUsable(subnet, end)) {
    return { error: 'Both addresses must be usable addresses of the subnet' };
  }
  if (start > end) return { error: 'The first address comes after the last' };
  const gatewayIp = ipToNumber(gateway);
  if (gatewayIp !== null && gatewayIp >= start && gatewayIp <= end) {
    return { error: `The range holds the gateway ${gateway}` };
  }
  return { value: { dhcp_start: numberToIp(start), dhcp_end: numberToIp(end) } };
}

/** A reservation to add, or the reason it is refused. */
export function readReservation(
  ipText: string,
  labelText: string,
  network: {
    subnet: Subnet | null;
    gateway: string;
    pool: { start: string; end: string } | null | undefined;
    reservations: readonly AddressReservation[];
  },
): { value: AddressReservation } | { error: string } {
  if (network.reservations.length >= MAX_RESERVATIONS) {
    return { error: `A network keeps at most ${MAX_RESERVATIONS} reservations` };
  }
  const ip = ipToNumber(ipText);
  if (ip === null) return { error: 'Type an IPv4 address, such as 192.168.1.40' };
  const label = labelText.trim();
  if (!label) return { error: 'Say what the address is for' };
  if (label.length > MAX_LABEL) return { error: `A label is at most ${MAX_LABEL} characters` };
  if (!network.subnet) return { error: 'The network has no subnet yet' };
  if (!isUsable(network.subnet, ip)) return { error: 'Not a usable address of the subnet' };
  const address = numberToIp(ip);
  if (address === network.gateway) return { error: 'That is the gateway' };
  if (inPool(ip, network.pool)) return { error: 'That address is inside the DHCP pool' };
  if (network.reservations.some(reservation => reservation.ip === address)) {
    return { error: 'That address is reserved already' };
  }
  return { value: { ip: address, label } };
}

/** A plan without its empty parts; null when nothing of the owner's is left. */
export function prunePlan(plan: NetworkPlan): NetworkPlan | null {
  const next: NetworkPlan = {};
  if (plan.ranges && Object.keys(plan.ranges).length > 0) next.ranges = plan.ranges;
  if (plan.host_start) next.host_start = plan.host_start;
  if (plan.host_block) next.host_block = plan.host_block;
  if (plan.dhcp_start && plan.dhcp_end) {
    next.dhcp_start = plan.dhcp_start;
    next.dhcp_end = plan.dhcp_end;
  }
  if (plan.reservations && plan.reservations.length > 0) next.reservations = plan.reservations;
  return Object.keys(next).length > 0 ? next : null;
}
