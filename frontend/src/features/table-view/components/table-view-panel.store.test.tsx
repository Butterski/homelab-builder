import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const apiGet = vi.hoisted(() => vi.fn());

vi.mock('@/lib/api', () => ({
  api: { get: apiGet },
  ApiError: class ApiError extends Error {},
  authHeaders: () => ({}),
}));
vi.mock('@/features/builder/api/builds', () => ({ buildApi: {} }));
vi.mock('@/features/builder/api/proposals', () => ({ proposalApi: {} }));

import { useBuilderStore, type ProposalPreviewState } from '@/features/builder/store/builder-store';
import { useTableViewPanel } from '../store/table-view-panel';
import { TableViewPanel } from './table-view-panel';

const routerId = '11111111-1111-4111-8111-111111111111';

// The panel runs on the real builder store: what it writes is what the
// autosave would save. Only the address plan request is replaced.
describe('TableViewPanel on the builder store', () => {
  beforeEach(() => {
    apiGet.mockReset();
    apiGet.mockResolvedValue({ revision: 3, zones: {}, networks: [], entries: [], issues: [] });
    useBuilderStore.getState().clearCurrentBuild();
    useBuilderStore.setState({ currentBuildId: 'b1', currentRevision: 3, buildStatus: 'ready' });
    useBuilderStore.getState().addHardware({
      id: routerId,
      type: 'router',
      name: 'Router',
      x: 100,
      y: 50,
      details: {},
    });
    useTableViewPanel.setState({ open: true });
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <TableViewPanel />
      </QueryClientProvider>,
    );
  });

  it('renames a device', () => {
    const input = screen.getByRole('textbox', { name: 'Name of Router' });
    fireEvent.change(input, { target: { value: 'Edge router' } });
    fireEvent.blur(input);
    expect(useBuilderStore.getState().hardwareNodes[0].name).toBe('Edge router');
  });

  it('adds the valid rows of a CSV in one undo step and lists the invalid one', async () => {
    const before = useBuilderStore.getState().historyPast.length;
    const csv = 'Name,Type,IP,MAC\nNAS,nas,192.168.1.20,AA:BB:CC:DD:EE:FF\nPi,toaster,,\nCam,device,,\n';
    const file = new File([csv], 'devices.csv', { type: 'text/csv' });
    fireEvent.change(screen.getByLabelText('CSV file of devices'), { target: { files: [file] } });

    expect(await screen.findByText('Row 3: toaster is not a device type')).toBeInTheDocument();
    const state = useBuilderStore.getState();
    expect(state.hardwareNodes.map(node => node.name)).toEqual(['Router', 'NAS', 'Cam']);
    const nas = state.hardwareNodes[1];
    expect(nas).toMatchObject({ type: 'nas', ip: '192.168.1.20', mac_address: 'aa:bb:cc:dd:ee:ff', x: 100, y: 250 });
    expect(nas.details?.address_mode).toBe('static');
    expect(state.hardwareNodes[2]).toMatchObject({ x: 360, y: 250 });
    expect(state.historyPast.length).toBe(before + 1);

    useBuilderStore.getState().undo();
    expect(useBuilderStore.getState().hardwareNodes.map(node => node.name)).toEqual(['Router']);
  });

  it('writes nothing while a proposal is reviewed', async () => {
    act(() => useBuilderStore.setState({ proposalPreview: {} as ProposalPreviewState }));
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Name of Router' })).toBeDisabled());
    expect(screen.getByRole('button', { name: 'Import CSV' })).toBeDisabled();

    useBuilderStore.getState().addHardwareBatch([
      { id: 'x', type: 'pc', name: 'PC', x: 0, y: 0, details: {} },
    ]);
    expect(useBuilderStore.getState().hardwareNodes).toHaveLength(1);
  });
});
