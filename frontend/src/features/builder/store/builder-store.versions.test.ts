/**
 * Comparing and restoring versions in the builder store.
 *
 * The API modules are mocked; every test starts from a build loaded through
 * loadBuild, the same way the builder page opens one.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../api/builds', () => ({
  buildApi: {
    updateTopology: vi.fn(),
    get: vi.fn(),
    validateNetwork: vi.fn(),
  },
}));

vi.mock('../api/proposals', () => ({
  proposalApi: {},
}));

vi.mock('../../versions/api/versions', () => ({
  CURRENT_VERSION: 'current',
  versionsApi: { restore: vi.fn() },
}));

import { BuildConflictError, useBuilderStore } from './builder-store';
import { buildApi, type Build, type BuildEdge, type BuildNode } from '../api/builds';
import type { ProposalDiff } from '../api/proposals';
import { versionsApi, type VersionComparison } from '../../versions/api/versions';
import { ApiError } from '../../../lib/api';

const ROUTER = '11111111-1111-4111-8111-111111111111';
const SWITCH = '22222222-2222-4222-8222-222222222222';
const NAS = '33333333-3333-4333-8333-333333333333';
const OLD_AP = '44444444-4444-4444-8444-444444444444';

function serverBuild(revision: number, extra: { nas?: boolean; ap?: boolean } = {}): Build {
  const nodes: BuildNode[] = [
    { id: ROUTER, type: 'router', name: 'Router', x: 80, y: 80, ip: '192.168.1.1', details: { ports: 4 } },
    { id: SWITCH, type: 'switch', name: 'Switch', x: 80, y: 340, ip: '192.168.1.10', details: { ports: 8 } },
  ];
  const edges: BuildEdge[] = [
    { id: `e-${revision}-1`, source_node_id: ROUTER, source_handle: 'eth0', target_node_id: SWITCH, target_handle: 'target-0', type: 'ethernet', speed: '1 GbE', direction: 'auto' },
  ];
  if (extra.ap) {
    nodes.push({ id: OLD_AP, type: 'access_point', name: 'Old AP', x: 360, y: 600, ip: '192.168.1.20', details: {} });
    edges.push({ id: `e-${revision}-ap`, source_node_id: SWITCH, source_handle: 'eth1', target_node_id: OLD_AP, target_handle: 'target-0', type: 'wireless', speed: '1 GbE', direction: 'auto' });
  }
  if (extra.nas) {
    nodes.push({ id: NAS, type: 'nas', name: 'Backup NAS', x: 80, y: 600, ip: '192.168.1.100', details: { storage: 8000 } });
    edges.push({ id: `e-${revision}-nas`, source_node_id: SWITCH, source_handle: 'eth0', target_node_id: NAS, target_handle: 'target-0', type: 'ethernet', speed: '1 GbE', direction: 'auto' });
  }
  return {
    id: 'build-1', user_id: 'user-1', name: 'Home Lab', revision, settings: {},
    created_at: '2026-10-01T10:00:00Z', updated_at: '2026-10-01T10:00:00Z', nodes, edges,
  };
}

/** From a version with a NAS to the build as it is now, with the old access point instead. */
function comparison(): VersionComparison {
  const diff: ProposalDiff = {
    counts: {
      nodes_added: 1, nodes_removed: 1, nodes_changed: 0, connections_added: 1, connections_removed: 1,
      connections_changed: 0, vms_added: 0, vms_removed: 0, vms_changed: 0, components_added: 0,
      components_removed: 0, ip_changes: 0, total: 4,
    },
    nodes: {
      added: [{ id: OLD_AP, name: 'Old AP', type: 'access_point', ip: '192.168.1.20' }],
      removed: [{ id: NAS, name: 'Backup NAS', type: 'nas' }],
      changed: [],
    },
    connections: {
      added: [{ source: SWITCH, target: OLD_AP, source_name: 'Switch', target_name: 'Old AP', type: 'wireless' }],
      removed: [{ source: SWITCH, target: NAS, source_name: 'Switch', target_name: 'Backup NAS', type: 'ethernet' }],
      changed: [],
    },
    vms: { added: [], removed: [], changed: [] },
    components: { added: [], removed: [] },
    ip_changes: [],
  };
  return {
    from: { id: 'v1', label: 'Before NAS', revision: 2, created_at: '2026-10-02T10:00:00Z' },
    to: { id: 'current', label: 'Now', revision: 3, created_at: '2026-10-03T10:00:00Z' },
    diff,
    base: serverBuild(2, { nas: true }),
    preview: { build: serverBuild(3, { ap: true }) },
  };
}

const names = () => useBuilderStore.getState().hardwareNodes.map(node => node.name);

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(buildApi.validateNetwork).mockResolvedValue({ valid: true, errors: [], warnings: [] });
  useBuilderStore.getState().clearCurrentBuild();
  const build = serverBuild(3, { ap: true });
  useBuilderStore.getState().loadBuild(build.id, build.name, build);
});

describe('version comparison', () => {
  it('draws the newer version over the older one without touching the live canvas', () => {
    const before = useBuilderStore.getState();
    before.startVersionComparison(comparison());

    const state = useBuilderStore.getState();
    expect(state.nodes).toBe(before.nodes);
    expect(state.edges).toBe(before.edges);
    expect(state.hardwareNodes).toBe(before.hardwareNodes);
    expect(state.hasUnsavedChanges()).toBe(false);

    const preview = state.proposalPreview!;
    expect(preview.comparison).toEqual({ from: comparison().from, to: comparison().to });
    const byId = new Map(preview.nodes.map(node => [node.id, node]));
    expect(byId.get(OLD_AP)?.className).toContain('proposal-diff-added');
    // The removed NAS is drawn as a ghost from the older version, which the live canvas lacks.
    expect(byId.get(NAS)?.className).toContain('proposal-diff-removed');
    expect(preview.changedNodeIds).toEqual(expect.arrayContaining([OLD_AP, NAS]));
  });

  it('blocks undo while it is open', () => {
    useBuilderStore.getState().removeHardware(OLD_AP);
    expect(names()).toEqual(['Router', 'Switch']);
    useBuilderStore.getState().startVersionComparison(comparison());
    useBuilderStore.getState().undo();
    expect(names()).toEqual(['Router', 'Switch']);
    useBuilderStore.getState().endProposalPreview();
    useBuilderStore.getState().undo();
    expect(names()).toEqual(['Router', 'Switch', 'Old AP']);
  });
});

describe('restoring a version', () => {
  it('loads the restored build as one undo step and closes the comparison', async () => {
    vi.mocked(versionsApi.restore).mockResolvedValueOnce({
      build: serverBuild(4, { nas: true }),
      validation: { valid: false, errors: [{ node_id: NAS, message: 'conflict' }], warnings: [] },
    });
    useBuilderStore.getState().startVersionComparison(comparison());

    await useBuilderStore.getState().restoreVersion('v1');

    expect(versionsApi.restore).toHaveBeenCalledWith('build-1', 'v1', 3);
    expect(buildApi.updateTopology).not.toHaveBeenCalled();
    let state = useBuilderStore.getState();
    expect(state.proposalPreview).toBeNull();
    expect(state.currentRevision).toBe(4);
    expect(names()).toEqual(['Router', 'Switch', 'Backup NAS']);
    expect(state.validationIssues).toEqual([{ node_id: NAS, message: 'conflict', type: 'error' }]);
    expect(state.hasUnsavedChanges()).toBe(false);
    expect(state.historyPast).toHaveLength(1);

    state.undo();
    state = useBuilderStore.getState();
    expect(names()).toEqual(['Router', 'Switch', 'Old AP']);
    expect(state.historyPast).toHaveLength(0);
  });

  it('saves pending edits first and restores on the revision that save made', async () => {
    const order: string[] = [];
    vi.mocked(buildApi.updateTopology).mockImplementationOnce(async () => {
      order.push('save');
      return { build: serverBuild(4, { ap: true }) };
    });
    vi.mocked(versionsApi.restore).mockImplementationOnce(async () => {
      order.push('restore');
      return { build: serverBuild(5, { nas: true }) };
    });
    useBuilderStore.getState().updateHardware(ROUTER, { name: 'Edge Router' });

    await useBuilderStore.getState().restoreVersion('v1');

    expect(order).toEqual(['save', 'restore']);
    expect(versionsApi.restore).toHaveBeenCalledWith('build-1', 'v1', 4);
    // Undo brings back the edit that was saved before the restore.
    useBuilderStore.getState().undo();
    expect(names()).toEqual(['Edge Router', 'Switch', 'Old AP']);
  });

  it('takes over the build saved elsewhere on a conflict and keeps ours one undo step away', async () => {
    vi.mocked(versionsApi.restore).mockRejectedValueOnce(
      new ApiError(409, 'UNKNOWN', 'build was changed', {
        error: 'build was changed',
        build: serverBuild(5, { nas: true }),
      }),
    );

    await expect(useBuilderStore.getState().restoreVersion('v1')).rejects.toBeInstanceOf(BuildConflictError);

    const state = useBuilderStore.getState();
    expect(state.currentRevision).toBe(5);
    expect(names()).toEqual(['Router', 'Switch', 'Backup NAS']);
    expect(state.historyPast).toHaveLength(1);
    state.undo();
    expect(names()).toEqual(['Router', 'Switch', 'Old AP']);
  });
});
