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
import { estimateNodeSize } from '@/features/builder/lib/layout/from-flow';
import { rackBox, rackSpecOf } from '@/features/builder/lib/rack/geometry';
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
    const top = 50 + estimateNodeSize(state.hardwareNodes[0]).height + 120;
    expect(nas).toMatchObject({ type: 'nas', ip: '192.168.1.20', mac_address: 'aa:bb:cc:dd:ee:ff', x: 100, y: top });
    expect(nas.details?.address_mode).toBe('static');
    expect(state.hardwareNodes[2]).toMatchObject({ x: 360, y: top });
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

  const importCsv = (csv: string) =>
    fireEvent.change(screen.getByLabelText('CSV file of devices'), {
      target: { files: [new File([csv], 'devices.csv', { type: 'text/csv' })] },
    });
  const names = () => useBuilderStore.getState().hardwareNodes.map(node => node.name);

  it('refuses a RAM figure that is not whole and says why', () => {
    act(() =>
      useBuilderStore.getState().addHardware({
        id: 'nas',
        type: 'nas',
        name: 'NAS',
        x: 0,
        y: 0,
        details: {},
        vms: [{ id: 'vm1', name: 'Web', type: 'vm', ram_mb: 1024, status: 'running' }],
      }),
    );
    fireEvent.click(screen.getByRole('tab', { name: 'Guests (1)' }));
    const input = screen.getByRole('textbox', { name: 'RAM (MB) of Web' });
    fireEvent.change(input, { target: { value: '1536.5' } });
    fireEvent.blur(input);
    expect(screen.getByRole('alert')).toHaveTextContent('RAM is a whole number of megabytes.');
    expect(useBuilderStore.getState().hardwareNodes[1].vms?.[0].ram_mb).toBe(1024);
  });

  it('shows labels instead of the stored ids', () => {
    act(() =>
      useBuilderStore.getState().addHardware({
        id: 'nas',
        type: 'nas',
        name: 'NAS',
        x: 0,
        y: 0,
        details: {},
        vms: [{ id: 'vm1', name: 'Web', type: 'lxc', status: 'running', details: { address_mode: 'dhcp' } }],
      }),
    );
    fireEvent.click(screen.getByRole('tab', { name: 'Guests (1)' }));
    const row = screen.getByRole('textbox', { name: 'Name of Web' }).closest('tr')!;
    expect(row).toHaveTextContent('LXC');
    expect(row).toHaveTextContent('DHCP');
    expect(row).not.toHaveTextContent('lxc');
  });

  it('cancels a cell edit on Escape and keeps the table open', () => {
    const input = screen.getByRole('textbox', { name: 'Name of Router' });
    fireEvent.change(input, { target: { value: 'Edge' } });
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(useTableViewPanel.getState().open).toBe(true);
    expect(screen.getByRole('textbox', { name: 'Name of Router' })).toHaveValue('Router');
  });

  it("sets a router's address through its LAN gateway", () => {
    const input = screen.getByRole('textbox', { name: 'IP of Router' });
    fireEvent.change(input, { target: { value: '10.0.0.1' } });
    fireEvent.blur(input);
    const router = useBuilderStore.getState().hardwareNodes[0];
    expect(router.ip).toBe('10.0.0.1');
    expect((router.details as { subnet_mask?: string }).subnet_mask).toBe('255.255.255.0');
  });

  it('says why a MAC is refused', () => {
    const input = screen.getByRole('textbox', { name: 'MAC of Router' });
    fireEvent.change(input, { target: { value: 'zz' } });
    fireEvent.blur(input);
    expect(screen.getByRole('alert')).toHaveTextContent('Type a MAC address such as aa:bb:cc:dd:ee:ff');
    expect(useBuilderStore.getState().hardwareNodes[0].mac_address).toBeFalsy();
  });

  it('gives no address cell to a device without an address', () => {
    act(() => useBuilderStore.getState().addHardware({ id: 'ups', type: 'ups', name: 'UPS', x: 0, y: 0, details: {} }));
    expect(screen.queryByRole('textbox', { name: 'IP of UPS' })).toBeNull();
  });

  it('offers a speed only on Ethernet cables', () => {
    act(() => {
      useBuilderStore.getState().addHardware({ id: 'ap', type: 'access_point', name: 'AP', x: 0, y: 0, details: {} });
      useBuilderStore.getState().addHardware({ id: 'pc', type: 'pc', name: 'PC', x: 0, y: 0, details: {} });
      useBuilderStore.setState({
        edges: [
          { id: 'e1', source: routerId, target: 'ap', data: { connection_type: 'ethernet', speed: '1 GbE' } },
          { id: 'e2', source: 'ap', target: 'pc', data: { connection_type: 'wireless' } },
        ],
      });
    });
    fireEvent.click(screen.getByRole('tab', { name: 'Cables (2)' }));
    expect(screen.getByRole('combobox', { name: 'Speed of Router to AP' })).toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: 'Speed of AP to PC' })).toBeNull();
  });

  it('imports the type labels of an exported CSV, refuses control characters and addresses on devices without one', async () => {
    importCsv('Name,Type,IP\nAP,Access point,\nBox,SERVER,\nTable,lan_table,\n"Two\nlines",pc,\nUPS,UPS,192.168.1.9\n');
    expect(await screen.findByText('Row 5: the name holds a line break, a tab or another control character')).toBeInTheDocument();
    expect(screen.getByText('Row 6: a UPS takes no address')).toBeInTheDocument();
    expect(useBuilderStore.getState().hardwareNodes.slice(1).map(node => node.type)).toEqual([
      'access_point',
      'server_v2',
      'lan_table',
    ]);
  });

  it('leaves an address inside a DHCP pool to the plan and says so', async () => {
    act(() =>
      useBuilderStore.getState().updateHardware(routerId, {
        details: { dhcp_pool: { start: '192.168.1.50', end: '192.168.1.135', size: 86, clients: 0 } },
      }),
    );
    importCsv('name,type,ip\nNAS,nas,192.168.1.120\nPC,pc,192.168.1.200\n');
    expect(
      await screen.findByText('Row 2: 192.168.1.120 is inside the DHCP pool of Router, so the plan gives NAS an address.'),
    ).toBeInTheDocument();
    const [, nas, pc] = useBuilderStore.getState().hardwareNodes;
    expect(nas.ip || '').toBe('');
    expect(nas.details?.address_mode).toBeUndefined();
    expect(pc).toMatchObject({ ip: '192.168.1.200', details: { address_mode: 'static' } });
  });

  it('places imported devices below a rack and what is mounted in it', async () => {
    // A mounted device is drawn at its unit; its stored position says nothing.
    const child = { id: 'srv', type: 'server_v2' as const, name: 'Server', x: 10, y: 1000, details: {}, parent_id: 'rack' };
    act(() => {
      useBuilderStore.getState().addHardware({ id: 'rack', type: 'rack', name: 'Rack', x: 0, y: 50, details: { rack_size: 12 } });
      useBuilderStore.getState().addHardware(child);
    });
    importCsv('name,type\nPC,pc\n');
    await waitFor(() => expect(names()).toContain('PC'));
    const pc = useBuilderStore.getState().hardwareNodes.find(node => node.name === 'PC');
    const rack = useBuilderStore.getState().hardwareNodes.find(node => node.id === 'rack')!;
    expect(pc!.y).toBeGreaterThanOrEqual(rack.y + rackBox(rackSpecOf(rack.details), ['front']).height);
  });
});
