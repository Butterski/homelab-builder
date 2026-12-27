import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { useBuilderStore } from '@/features/builder/store/builder-store';

// Mirrors GET /api/builds/:id/traffic (services/traffic.go) and the rules kept
// in the build's settings.traffic (services/build_settings.go).

/** The zone id of everything outside the build. */
export const INTERNET = 'internet';

/**
 * Whether one zone may reach another. A rule to the Internet only blocks
 * (`ports: ['any']`); every other rule allows the listed ports.
 */
export interface TrafficRule {
  /** "internet" or the id of a network of the address plan. */
  from: string;
  to: string;
  action: 'allow' | 'block';
  /** "any", "icmp", "tcp/443", "udp/1000-2000". */
  ports: string[];
  comment?: string;
}

export interface ZoneService {
  guest_id: string;
  host_id: string;
  name: string;
  ports: string[];
}

export interface TrafficZone {
  id: string;
  name: string;
  kind: 'internet' | 'router' | 'nat' | 'port';
  role: 'wan' | 'lan' | 'dmz';
  subnet: string;
  members: number;
  services: ZoneService[];
}

export type CellAllowed = 'all' | 'none' | 'ports';

export interface TrafficCell {
  from: string;
  to: string;
  allowed: CellAllowed;
  ports: string[];
  source: 'rule' | 'default';
}

export interface TrafficIssue {
  code: string;
  level: 'error' | 'warning' | 'info';
  message: string;
  from?: string;
  to?: string;
  node_id?: string;
}

export interface TrafficReport {
  revision: number;
  zones: TrafficZone[];
  rules: TrafficRule[];
  cells: TrafficCell[];
  issues: TrafficIssue[];
  /** Whether the build has traffic rules at all (settings.traffic). */
  enabled: boolean;
}

export const trafficApi = {
  get: (buildId: string) => api.get<TrafficReport>(`/api/builds/${buildId}/traffic`),
};

/**
 * The traffic matrix of the open build, asked again for every saved revision.
 * Called only by the open panel, once the build is loaded; `active` false keeps it idle.
 */
export function useTrafficReport(active = true) {
  const buildId = useBuilderStore(state => state.currentBuildId);
  const revision = useBuilderStore(state => state.currentRevision);
  const ready = useBuilderStore(state => state.buildStatus === 'ready');
  return useQuery({
    queryKey: ['traffic', buildId, revision],
    queryFn: () => trafficApi.get(buildId!),
    enabled: active && ready && !!buildId,
    staleTime: Infinity,
    // An inactive caller (the canvas) is not re-rendered when another one fetches the report.
    notifyOnChangeProps: active ? undefined : [],
    placeholderData: (previous, previousQuery) =>
      previousQuery?.queryKey[1] === buildId ? previous : undefined,
  });
}
