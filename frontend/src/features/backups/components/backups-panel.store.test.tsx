import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { HardwareNode } from '@/types';
import type { BackupJob, BackupReport } from '../api/backups';

const apiGet = vi.hoisted(() => vi.fn());

vi.mock('@/lib/api', () => ({
  api: { get: apiGet },
  ApiError: class ApiError extends Error {},
  authHeaders: () => ({}),
}));
vi.mock('@/features/builder/api/builds', () => ({ buildApi: {} }));
vi.mock('@/features/builder/api/proposals', () => ({ proposalApi: {} }));

import { useBuilderStore, type ProposalPreviewState } from '@/features/builder/store/builder-store';
import { removeJob, stopChecking, upsertJob } from '../lib/backup-writes';
import { useBackupsPanel } from '../store/backups-panel';
import { BackupsPanel } from './backups-panel';

const nodes: HardwareNode[] = [
  { id: 'nas', type: 'nas', name: 'NAS', ip: '192.168.1.100', x: 0, y: 0, details: {} },
  { id: 'srv', type: 'server', name: 'Server', ip: '192.168.1.20', x: 0, y: 0, details: {} },
];

const report: BackupReport = {
  revision: 3,
  enabled: false,
  holders: [
    { id: 'nas', kind: 'node', name: 'NAS', machine_id: 'nas', copies: 1, other_machine: false, offsite: false, jobs: [] },
  ],
  jobs: [],
  issues: [],
};

const job: BackupJob = {
  id: '33333333-3333-4333-8333-333333333333',
  name: 'Nightly',
  sources: ['nas'],
  target: { kind: 'node', id: 'srv' },
  tool: 'restic',
  schedule: 'daily',
  keep: { daily: 7, weekly: 4, monthly: 6 },
};

const storedJobs = () => useBuilderStore.getState().buildSettings.backups?.jobs;

// The panel runs on the real builder store: what it writes is what the
// autosave would save. Only the request is replaced.
describe('BackupsPanel on the builder store', () => {
  beforeEach(() => {
    apiGet.mockReset();
    apiGet.mockResolvedValue(report);
    useBuilderStore.getState().clearCurrentBuild();
    useBuilderStore.setState({
      currentBuildId: 'b1',
      currentRevision: 3,
      buildStatus: 'ready',
      hardwareNodes: nodes,
    });
    useBackupsPanel.setState({ open: true });
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <BackupsPanel />
      </QueryClientProvider>,
    );
  });

  it('shows the holders and adds a first job to the settings', async () => {
    expect(await screen.findByRole('rowheader', { name: 'NAS' })).toBeInTheDocument();
    expect(apiGet).toHaveBeenCalledWith('/api/builds/b1/backups');
    expect(screen.getByText(/^Backups are not checked yet\. A job copies/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Add a job' }));
    const form = screen.getByRole('form', { name: 'Backup job' });
    fireEvent.change(within(form).getByLabelText('Name'), { target: { value: ' Nightly ' } });
    fireEvent.click(within(form).getByLabelText('NAS'));
    fireEvent.change(within(form).getByLabelText('Stores to'), { target: { value: 'node:srv' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Save job' }));

    const jobs = storedJobs();
    expect(jobs).toHaveLength(1);
    expect(jobs![0]).toMatchObject({
      name: 'Nightly',
      sources: ['nas'],
      target: { kind: 'node', id: 'srv' },
      tool: 'restic',
      schedule: 'daily',
      keep: { daily: 7, weekly: 4, monthly: 6 },
    });
    expect(screen.getByRole('button', { name: 'Stop checking backups' })).toBeInTheDocument();
  });

  it('adds a job where crypto.randomUUID is missing (plain HTTP)', async () => {
    await screen.findByRole('rowheader', { name: 'NAS' });
    vi.stubGlobal('crypto', { getRandomValues: crypto.getRandomValues.bind(crypto) });
    try {
      fireEvent.click(screen.getByRole('button', { name: 'Add a job' }));
      const form = screen.getByRole('form', { name: 'Backup job' });
      fireEvent.change(within(form).getByLabelText('Name'), { target: { value: 'Nightly' } });
      fireEvent.click(within(form).getByLabelText('NAS'));
      fireEvent.change(within(form).getByLabelText('Stores to'), { target: { value: 'node:srv' } });
      fireEvent.click(within(form).getByRole('button', { name: 'Save job' }));
    } finally {
      vi.unstubAllGlobals();
    }
    expect(storedJobs()?.[0]?.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });

  it('refuses a job without a source and writes nothing', async () => {
    await screen.findByRole('rowheader', { name: 'NAS' });
    fireEvent.click(screen.getByRole('button', { name: 'Add a job' }));
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Nightly' } });
    fireEvent.change(screen.getByLabelText('Label'), { target: { value: 'Backblaze B2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save job' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Tick at least one thing to back up.');
    expect(storedJobs()).toBeUndefined();
  });

  it('removes a job and stops checking', async () => {
    act(() => useBuilderStore.getState().setBackupJobs([job]));
    fireEvent.click(await screen.findByRole('button', { name: 'Remove Nightly' }));
    expect(storedJobs()).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: 'Stop checking backups' }));
    expect('backups' in useBuilderStore.getState().buildSettings).toBe(false);
  });

  it('changes nothing while a proposal is reviewed', async () => {
    act(() => useBuilderStore.getState().setBackupJobs([job]));
    await screen.findByRole('rowheader', { name: 'NAS' });
    act(() => useBuilderStore.setState({ proposalPreview: {} as ProposalPreviewState }));
    expect(screen.getByRole('button', { name: 'Remove Nightly' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Stop checking backups' })).toBeDisabled();
    expect(upsertJob({ ...job, id: '44444444-4444-4444-8444-444444444444' })).toBe(false);
    expect(removeJob(job.id)).toBe(false);
    expect(stopChecking()).toBe(false);
    act(() => useBuilderStore.getState().setBackupJobs(null));
    expect(storedJobs()).toEqual([job]);
    expect(screen.getByText(/Close it to change the backup\s+plan\./)).toBeInTheDocument();
  });
});
