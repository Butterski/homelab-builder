import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

vi.mock('@/features/builder/api/builds', () => ({
  buildApi: { updateTopology: vi.fn(), validateNetwork: vi.fn() },
}));
vi.mock('@/features/builder/api/proposals', () => ({ proposalApi: {} }));
vi.mock('../api/versions', () => ({
  CURRENT_VERSION: 'current',
  versionsApi: {
    list: vi.fn(),
    create: vi.fn(),
    rename: vi.fn(),
    remove: vi.fn(),
    compare: vi.fn(),
    restore: vi.fn(),
  },
}));

import { buildApi, type Build } from '@/features/builder/api/builds';
import type { ProposalDiff } from '@/features/builder/api/proposals';
import { useBuilderStore } from '@/features/builder/store/builder-store';
import { ApiError } from '@/lib/api';
import { versionsApi, type VersionList, type VersionSummary } from '../api/versions';
import { useHistoryPanel } from '../store/history-panel';
import { HistoryDialog } from './history-dialog';

const ROUTER = '11111111-1111-4111-8111-111111111111';
const SWITCH = '22222222-2222-4222-8222-222222222222';

function build(revision: number): Build {
  return {
    id: 'build-1', user_id: 'user-1', name: 'Home Lab', revision, settings: {},
    created_at: '2026-10-01T10:00:00Z', updated_at: '2026-10-01T10:00:00Z',
    nodes: [
      { id: ROUTER, type: 'router', name: 'Router', x: 80, y: 80, ip: '192.168.1.1', details: {} },
      { id: SWITCH, type: 'switch', name: 'Switch', x: 80, y: 340, ip: '192.168.1.10', details: {} },
    ],
    edges: [
      { id: 'e1', source_node_id: ROUTER, source_handle: 'eth0', target_node_id: SWITCH, target_handle: 'target-0', type: 'ethernet', speed: '1 GbE', direction: 'auto' },
    ],
  };
}

function version(id: string, extra: Partial<VersionSummary>): VersionSummary {
  return {
    id, kind: 'checkpoint', reason: 'editing', name: '', revision: 2, devices: 2, connections: 1,
    guests: 0, created_at: '2026-10-01T09:00:00Z', ...extra,
  };
}

const list: VersionList = {
  versions: [
    version('v-named', { kind: 'named', reason: '', name: 'Before NAS', devices: 3, connections: 2, guests: 1 }),
    version('v-apply', { reason: 'before_apply' }),
    version('v-edit', { reason: 'editing' }),
  ],
  limits: { checkpoints: 50, named: 100 },
};

const emptyDiff: ProposalDiff = {
  counts: {
    nodes_added: 0, nodes_removed: 0, nodes_changed: 0, connections_added: 0, connections_removed: 0,
    connections_changed: 0, vms_added: 0, vms_removed: 0, vms_changed: 0, components_added: 0,
    components_removed: 0, ip_changes: 0, total: 0,
  },
  nodes: { added: [], removed: [], changed: [] },
  connections: { added: [], removed: [], changed: [] },
  vms: { added: [], removed: [], changed: [] },
  components: { added: [], removed: [] },
  ip_changes: [],
};

const compareButton = () => screen.getByRole('button', { name: 'Compare selected' });

// The dialog runs on the real builder store with a loaded build; only the requests are replaced.
describe('HistoryDialog', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(versionsApi.list).mockResolvedValue(list);
    vi.mocked(buildApi.validateNetwork).mockResolvedValue({ valid: true, errors: [], warnings: [] });
    useBuilderStore.getState().clearCurrentBuild();
    const loaded = build(3);
    useBuilderStore.getState().loadBuild(loaded.id, loaded.name, loaded);
    useHistoryPanel.setState({ open: true });
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <HistoryDialog />
      </QueryClientProvider>,
    );
  });

  it('lists the build as it is now, then every version with its label and size', async () => {
    expect(await screen.findByText('Before NAS')).toBeInTheDocument();
    expect(versionsApi.list).toHaveBeenCalledWith('build-1');
    expect(screen.getByText(/Now · revision/)).toHaveTextContent('Now · revision 3');
    expect(screen.getByText('Before a proposal was applied')).toBeInTheDocument();
    expect(screen.getByText('Checkpoint')).toBeInTheDocument();
    expect(screen.getByText('3 devices · 2 connections · 1 guest')).toBeInTheDocument();
    // A named version is renamed and deleted; a checkpoint is kept under a name.
    expect(screen.getByRole('button', { name: 'Rename “Before NAS”' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Delete “Before NAS”' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Keep “Checkpoint”' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Delete “Checkpoint”' })).not.toBeInTheDocument();
    expect(screen.getByText(/newest 50 checkpoints are kept; up to 100 named versions/)).toBeInTheDocument();
  });

  it('saves pending edits before the version is taken, then posts its name', async () => {
    const order: string[] = [];
    vi.mocked(buildApi.updateTopology).mockImplementationOnce(async () => {
      order.push('save');
      return { build: build(4) };
    });
    vi.mocked(versionsApi.create).mockImplementationOnce(async () => {
      order.push('create');
      return version('v-new', { kind: 'named', reason: '', name: 'Before VLANs', revision: 4 });
    });
    useBuilderStore.getState().updateHardware(SWITCH, { name: 'Core switch' });
    await screen.findByText('Before NAS');

    fireEvent.change(screen.getByLabelText('Save a version'), { target: { value: '  Before VLANs ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save version' }));

    await waitFor(() => expect(versionsApi.create).toHaveBeenCalledWith('build-1', 'Before VLANs'));
    expect(order).toEqual(['save', 'create']);
    expect(vi.mocked(buildApi.updateTopology).mock.calls[0][1].nodes.find(node => node.id === SWITCH)?.name).toBe(
      'Core switch',
    );
    await waitFor(() => expect(screen.getByLabelText('Save a version')).toHaveValue(''));
  });

  it('shows why the server refused a version', async () => {
    vi.mocked(versionsApi.create).mockRejectedValueOnce(
      new ApiError(409, 'version_limit', 'This build already has 100 named versions'),
    );
    await screen.findByText('Before NAS');

    fireEvent.change(screen.getByLabelText('Save a version'), { target: { value: 'One more' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save version' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('This build already has 100 named versions');
    expect(buildApi.updateTopology).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Save a version')).toHaveValue('One more');
  });

  it('compares exactly two ticked rows, now included', async () => {
    vi.mocked(versionsApi.compare).mockResolvedValueOnce({
      from: { id: 'v-named', label: 'Before NAS', revision: 2, created_at: '2026-10-01T09:00:00Z' },
      to: { id: 'current', label: 'Now', revision: 3, created_at: '2026-10-01T10:00:00Z' },
      diff: emptyDiff,
      base: build(2),
      preview: { build: build(3) },
    });
    await screen.findByText('Before NAS');
    expect(compareButton()).toBeDisabled();

    fireEvent.click(screen.getByRole('checkbox', { name: 'Select now for comparing' }));
    expect(compareButton()).toBeDisabled();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select “Before NAS” for comparing' }));
    expect(compareButton()).toBeEnabled();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select “Checkpoint” for comparing' }));
    expect(compareButton()).toBeDisabled();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select “Checkpoint” for comparing' }));

    fireEvent.click(compareButton());

    await waitFor(() => expect(useHistoryPanel.getState().open).toBe(false));
    expect(versionsApi.compare).toHaveBeenCalledWith('build-1', 'current', 'v-named');
    expect(useBuilderStore.getState().proposalPreview?.comparison?.from.label).toBe('Before NAS');
  });
});
