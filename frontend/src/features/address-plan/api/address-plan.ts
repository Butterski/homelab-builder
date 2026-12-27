import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import type { AddressMode } from '@/lib/address-mode';
import type { IPv6Mode, NetworkPlan } from '@/types';
import { useBuilderStore } from '@/features/builder/store/builder-store';

// Mirrors GET /api/builds/:id/address-plan: what hlbIPAM makes of the stored
// build, calculated without writing anything.

/** Where a device type starts in a network by default. */
export interface ZoneDefaults {
  base_offset: number;
  step: number;
  can_host_vms: boolean;
}

/** A router's own LAN, the LAN behind a NAT gateway, or a network on a gateway port. */
export type NetworkKind = 'router' | 'nat' | 'port';

export interface PlanNetwork {
  /** The network's id in hlbIPAM: "<node>", "<node>:lan" or "<node>:<handle>". */
  id: string;
  /** The gateway device that holds the network's settings. */
  node_id: string;
  /** Where the owner's plan of it is kept: `address_plan[key]` on the gateway. */
  key: string;
  kind: NetworkKind;
  name: string;
  subnet: string;
  gateway: string;
  dhcp_enabled: boolean;
  dhcp_pool: { start: string; end: string; size: number; clients: number } | null;
  capacity: number;
  assigned: number;
  free: number;
  /** The values in effect, defaults included. */
  host_start: number;
  host_block: number;
  plan: NetworkPlan | null;
  /** The network's /64 when IPv6 is planned. */
  ipv6_prefix?: string;
}

export interface PlanEntry {
  id: string;
  kind: 'node' | 'guest' | 'interface';
  /** The device a guest runs on, or the host of an interface. */
  host_id?: string;
  name: string;
  type: string;
  network_id: string | null;
  mode: AddressMode;
  ip: string;
  /** With IPv6 on: the mode in effect, defaults included, and the address. */
  ipv6_mode?: IPv6Mode;
  ipv6?: string;
}

export interface PlanIssue {
  /** A device, a guest or a network id (network ids keep their ":suffix"). */
  node_id: string;
  message: string;
  level: 'error' | 'warning';
}

export interface AddressPlan {
  revision: number;
  zones: Record<string, ZoneDefaults>;
  networks: PlanNetwork[];
  entries: PlanEntry[];
  issues: PlanIssue[];
  ipv6?: { enabled: boolean; prefix: string };
}

export const addressPlanApi = {
  get: (buildId: string) => api.get<AddressPlan>(`/api/builds/${buildId}/address-plan`),
};

/**
 * The address plan of the open build, asked again for every saved revision.
 * Called only by the open panel, and only once the build is loaded: the
 * answer runs the whole address calculation on the server.
 */
export function useAddressPlan() {
  const buildId = useBuilderStore(state => state.currentBuildId);
  const revision = useBuilderStore(state => state.currentRevision);
  const ready = useBuilderStore(state => state.buildStatus === 'ready');
  return useQuery({
    queryKey: ['address-plan', buildId, revision],
    queryFn: () => addressPlanApi.get(buildId!),
    enabled: ready && !!buildId,
    staleTime: Infinity,
    // The plan of the revision before stays on screen while the next one loads,
    // but never the plan of another build.
    placeholderData: (previous, previousQuery) =>
      previousQuery?.queryKey[1] === buildId ? previous : undefined,
  });
}
