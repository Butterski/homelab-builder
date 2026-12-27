import type { HardwareNode, HardwareSpec, HardwareType, HostBond } from '../../../types';
import type { CableEnds } from './port-config';

// Extra network interfaces of a host: data NICs beyond the uplink and a
// management port (BMC). The backend mirrors these rules in
// services/host_interfaces.go and topology_ports.go (ValidHandles).

export const MULTI_NIC_TYPES: ReadonlySet<HardwareType> = new Set<HardwareType>([
  'server',
  'server_v2',
  'nas',
  'pc',
  'minipc',
  'sbc',
]);

export const MAX_NICS = 4;

/** Whether a handle is a host's extra NIC (`nic-N`) or its BMC port. */
export function isSecondaryHandle(handle?: string | null): boolean {
  return !!handle && (handle === 'bmc' || /^nic-\d+$/.test(handle));
}

const record = (details: unknown): Record<string, unknown> =>
  details && typeof details === 'object' ? (details as Record<string, unknown>) : {};

/** The number of data NICs, 1..4; NIC 1 is the uplink (`target-0`). */
export function nicCount(details: unknown): number {
  const value = record(details).nic_count;
  if (typeof value !== 'number' || !Number.isFinite(value)) return 1;
  return Math.min(MAX_NICS, Math.max(1, Math.floor(value)));
}

export function hasBmc(details: unknown): boolean {
  return record(details).bmc === true;
}

/** The handles beyond `target-0`: nic-1.., then bmc. Empty for other types. */
export function secondaryHandles(type: HardwareType, details: unknown): string[] {
  if (!MULTI_NIC_TYPES.has(type)) return [];
  const handles: string[] = [];
  for (let n = 1; n < nicCount(details); n++) handles.push(`nic-${n}`);
  if (hasBmc(details)) handles.push('bmc');
  return handles;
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

/**
 * Sets the number of data NICs, never dropping a NIC that carries a cable.
 * Settings and bond memberships of the removed NICs are pruned; a bond left
 * with fewer than two members is removed.
 */
export function withNicCount(
  node: HardwareNode,
  edges: readonly CableEnds[],
  requested: number,
): { details: HardwareSpec; count: number; clamped: boolean } {
  let highest = 0;
  for (const edge of edges) {
    for (const [id, handle] of [
      [edge.source, edge.sourceHandle],
      [edge.target, edge.targetHandle],
    ] as const) {
      if (id !== node.id || !handle) continue;
      const match = /^nic-(\d+)$/.exec(handle);
      if (match) highest = Math.max(highest, Number(match[1]));
    }
  }
  const wanted = Math.min(MAX_NICS, Math.max(1, Math.floor(requested) || 1));
  const count = Math.max(wanted, highest + 1);
  const keep = (handle: string) => {
    const match = /^nic-(\d+)$/.exec(handle);
    return !match || Number(match[1]) < count;
  };

  const details: HardwareSpec = { ...node.details };
  if (count > 1) details.nic_count = count;
  else delete details.nic_count;
  if (details.host_ifaces) {
    const ifaces = Object.fromEntries(Object.entries(details.host_ifaces).filter(([handle]) => keep(handle)));
    if (Object.keys(ifaces).length > 0) details.host_ifaces = ifaces;
    else delete details.host_ifaces;
  }
  if (details.bonds) {
    const bonds = details.bonds
      .map(bond => ({ ...bond, members: bond.members.filter(keep) }))
      .filter(bond => bond.members.length >= 2);
    if (bonds.length > 0) details.bonds = bonds;
    else delete details.bonds;
  }
  return { details, count, clamped: count > wanted };
}

const BOND_MODE_SHORT: Record<string, string> = {
  '802.3ad': 'LACP',
  'active-backup': 'active-backup',
  'balance-alb': 'ALB',
};

function bondOf(data: unknown, handle?: string | null): string | null {
  if (!handle) return null;
  const node = record(data);
  if (typeof node.type !== 'string' || !MULTI_NIC_TYPES.has(node.type as HardwareType)) return null;
  const bonds = record(node.details).bonds;
  if (!Array.isArray(bonds)) return null;
  for (const bond of bonds as Array<{ name?: unknown; mode?: unknown; members?: unknown }>) {
    if (!Array.isArray(bond.members) || !bond.members.includes(handle)) continue;
    const mode = typeof bond.mode === 'string' ? BOND_MODE_SHORT[bond.mode] : undefined;
    return mode ? `${String(bond.name)} · ${mode}` : String(bond.name);
  }
  return null;
}

/** The badge text of a cable that is a bond member at either end, e.g. "bond0 · LACP"; null otherwise. */
export function bondLabel(
  sourceData: unknown,
  sourceHandle: string | null | undefined,
  targetData: unknown,
  targetHandle: string | null | undefined,
): string | null {
  return bondOf(sourceData, sourceHandle) ?? bondOf(targetData, targetHandle);
}

export const BOND_MODES: ReadonlyArray<{ value: HostBond['mode']; label: string }> = [
  { value: '802.3ad', label: 'LACP (802.3ad)' },
  { value: 'active-backup', label: 'Active-backup' },
  { value: 'balance-alb', label: 'Adaptive (balance-alb)' },
];
