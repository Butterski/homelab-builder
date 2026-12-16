import { api } from '@/lib/api';
import type { Build, TopologyUpdateResponse } from '@/features/builder/api/builds';
import type { ProposalDiff } from '@/features/builder/api/proposals';

// Mirrors the version routes of build_versions_handler.go.

/** A checkpoint the server took by itself, or a version the owner named. */
export type VersionKind = 'checkpoint' | 'named';
/** Why a checkpoint was taken; "" for a named version. */
export type VersionReason = 'editing' | 'before_apply' | 'before_restore' | '';

export interface VersionSummary {
  id: string;
  kind: VersionKind;
  reason: VersionReason;
  name: string;
  revision: number;
  devices: number;
  connections: number;
  guests: number;
  created_at: string;
}

export interface VersionList {
  versions: VersionSummary[];
  limits: { checkpoints: number; named: number };
}

/** One side of a comparison; id "current" is the build as it is now. */
export interface VersionRef {
  id: string;
  label: string;
  revision: number;
  created_at: string;
}

/** What changed from the older version (`from`) to the newer (`to`). */
export interface VersionComparison {
  from: VersionRef;
  to: VersionRef;
  diff: ProposalDiff;
  /** The build as `from` was. */
  base: Build;
  /** The build as `to` was. */
  preview: { build: Build };
}

/** Stands for the build as it is now in a comparison. */
export const CURRENT_VERSION = 'current';

const base = (buildId: string) => `/api/builds/${buildId}/versions`;

export const versionsApi = {
  list: (buildId: string) => api.get<VersionList>(base(buildId)),
  create: (buildId: string, name: string) => api.post<VersionSummary>(base(buildId), { name }),
  rename: (buildId: string, versionId: string, name: string) =>
    api.patch<VersionSummary>(`${base(buildId)}/${versionId}`, { name }),
  remove: (buildId: string, versionId: string) => api.del<void>(`${base(buildId)}/${versionId}`),
  compare: (buildId: string, from: string, to: string) =>
    api.get<VersionComparison>(
      `${base(buildId)}/compare?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`,
    ),
  /** Answers like a save: the build and its validation, or 409 with the build as it is. */
  restore: (buildId: string, versionId: string, revision: number) =>
    api.post<TopologyUpdateResponse>(`${base(buildId)}/${versionId}/restore`, { revision }),
};

