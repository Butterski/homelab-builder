import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { useBuilderStore } from '@/features/builder/store/builder-store';

// Mirrors GET /api/builds/:id/backups (services/backups.go) and the jobs kept
// in the build's settings.backups (services/build_settings.go).

export type BackupTool = 'restic' | 'pbs' | 'other';
export type BackupSchedule = 'hourly' | 'daily' | 'weekly' | 'monthly';

export interface BackupTarget {
  kind: 'node' | 'guest' | 'external';
  /** The node or guest id; node and guest targets only. */
  id?: string;
  /** What an external target is called, e.g. "Backblaze B2". */
  label?: string;
  /** Whether an external target lies off site; true when unset. */
  offsite?: boolean;
}

export interface BackupJob {
  id: string;
  name: string;
  /** Node or guest ids. */
  sources: string[];
  target: BackupTarget;
  tool: BackupTool;
  schedule: BackupSchedule;
  keep: { daily: number; weekly: number; monthly: number };
}

export interface BackupHolder {
  id: string;
  kind: 'node' | 'guest';
  name: string;
  host_id?: string;
  machine_id: string;
  copies: number;
  other_machine: boolean;
  offsite: boolean;
  jobs: string[];
}

export interface BackupIssue {
  code: string;
  level: 'error' | 'warning' | 'info';
  message: string;
  node_id?: string;
  job_id?: string;
}

export interface BackupReport {
  revision: number;
  /** Whether the build has settings.backups at all. */
  enabled: boolean;
  holders: BackupHolder[];
  jobs: BackupJob[];
  issues: BackupIssue[];
}

export const backupsApi = {
  get: (buildId: string) => api.get<BackupReport>(`/api/builds/${buildId}/backups`),
};

/**
 * The backup report of the open build, asked again for every saved revision.
 * Called only by an open panel, once the build is loaded; `active` false keeps it idle.
 */
export function useBackupReport(active = true) {
  const buildId = useBuilderStore(state => state.currentBuildId);
  const revision = useBuilderStore(state => state.currentRevision);
  const ready = useBuilderStore(state => state.buildStatus === 'ready');
  return useQuery({
    queryKey: ['backups', buildId, revision],
    queryFn: () => backupsApi.get(buildId!),
    enabled: active && ready && !!buildId,
    staleTime: Infinity,
    placeholderData: (previous, previousQuery) =>
      previousQuery?.queryKey[1] === buildId ? previous : undefined,
  });
}
