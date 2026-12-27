import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { HardwareNode } from '@/types';
import type { AddressPlan } from '../api/address-plan';

const apiGet = vi.hoisted(() => vi.fn());

vi.mock('@/lib/api', () => ({
  api: { get: apiGet },
  ApiError: class ApiError extends Error {},
  authHeaders: () => ({}),
}));
vi.mock('@/features/builder/api/builds', () => ({ buildApi: {} }));
vi.mock('@/features/builder/api/proposals', () => ({ proposalApi: {} }));

import { useBuilderStore, type ProposalPreviewState } from '@/features/builder/store/builder-store';
import { useAddressPlanPanel } from '../store/address-plan-panel';
import { AddressPlanPanel } from './address-plan-panel';

function nodeEntry(id: string, name: string, type: string, ip: string): AddressPlan['entries'][0] {
  return { id, kind: 'node', name, type, network_id: 'router', mode: 'auto', ip };
}

const router: HardwareNode = {
  id: 'router',
  type: 'router',
  name: 'Router',
  ip: '192.168.1.1',
  subnet_mask: '255.255.255.0',
  x: 0,
  y: 0,
  details: { dhcp_enabled: true },
};
const nas: HardwareNode = {
  id: 'nas',
  type: 'nas',
  name: 'Storage NAS',
  ip: '192.168.1.100',
  x: 0,
  y: 0,
  details: { model: 'DS923+' },
};
const coreSwitch: HardwareNode = {
  id: 'sw',
  type: 'switch',
  name: 'Core switch',
  ip: '192.168.1.10',
  x: 0,
  y: 0,
};

const plan: AddressPlan = {
  revision: 3,
  zones: {
    router: { base_offset: 1, step: 1, can_host_vms: false },
    switch: { base_offset: 10, step: 1, can_host_vms: false },
    access_point: { base_offset: 20, step: 1, can_host_vms: false },
    nas: { base_offset: 100, step: 10, can_host_vms: true },
  },
  networks: [
    {
      id: 'router',
      node_id: 'router',
      key: 'lan',
      kind: 'router',
      name: 'Router LAN',
      subnet: '192.168.1.0/24',
      gateway: '192.168.1.1',
      dhcp_enabled: true,
      dhcp_pool: { start: '192.168.1.50', end: '192.168.1.99', size: 50, clients: 4 },
      capacity: 253,
      assigned: 3,
      free: 200,
      host_start: 100,
      host_block: 10,
      plan: null,
    },
  ],
  entries: [
    nodeEntry('router', 'Router', 'router', '192.168.1.1'),
    { ...nodeEntry('nas', 'Storage NAS', 'nas', '192.168.1.100'), ipv6: 'fd12:3456:789a::100' },
    nodeEntry('sw', 'Core switch', 'switch', '192.168.1.10'),
    {
      id: 'nas:nic-1',
      kind: 'interface',
      host_id: 'nas',
      name: 'Storage NAS · NIC 2',
      type: 'nic',
      network_id: 'router',
      mode: 'auto',
      ip: '192.168.1.90',
    },
  ],
  issues: [{ node_id: 'nas', message: 'NAS address clashes with a reservation', level: 'warning' }],
};

const stored = (id: string) =>
  useBuilderStore.getState().hardwareNodes.find(node => node.id === id);

const reserve = (ip: string, label: string) => {
  fireEvent.change(screen.getByLabelText('Reserved address'), { target: { value: ip } });
  fireEvent.change(screen.getByLabelText('Reserved for'), { target: { value: label } });
  fireEvent.click(screen.getByRole('button', { name: 'Add reservation' }));
};

async function openNetworks() {
  fireEvent.click(await screen.findByRole('tab', { name: 'Networks' }));
  await screen.findByRole('button', { name: 'Apply ranges' });
}

// The panel runs on the real builder store: what it writes is what the
// autosave would save. Only the request is replaced.
describe('AddressPlanPanel on the builder store', () => {
  beforeEach(() => {
    apiGet.mockReset();
    apiGet.mockResolvedValue(plan);
    useBuilderStore.getState().clearCurrentBuild();
    useBuilderStore.setState({
      currentBuildId: 'b1',
      currentRevision: 3,
      buildStatus: 'ready',
      hardwareNodes: [router, nas, coreSwitch],
    });
    useAddressPlanPanel.setState({ open: true });
    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <AddressPlanPanel />
      </QueryClientProvider>,
    );
  });

  it('loads the plan of the open build and shows its issues', async () => {
    expect(await screen.findByText('Storage NAS')).toBeInTheDocument();
    expect(apiGet).toHaveBeenCalledWith('/api/builds/b1/address-plan');
    expect(screen.getByText('NAS address clashes with a reservation')).toBeInTheDocument();
  });

  it('writes the address mode of a device to the store', async () => {
    fireEvent.change(await screen.findByLabelText('Address mode of Storage NAS'), {
      target: { value: 'dhcp' },
    });
    expect(stored('nas')?.details?.address_mode).toBe('dhcp');
    expect(stored('nas')?.details?.model).toBe('DS923+');
  });

  it('keeps the current address when a device becomes static', async () => {
    fireEvent.change(await screen.findByLabelText('Address mode of Core switch'), {
      target: { value: 'static' },
    });
    expect(stored('sw')?.details?.address_mode).toBe('static');
    expect(stored('sw')?.ip).toBe('192.168.1.10');
  });

  it('writes a static interface address to host_ifaces', async () => {
    fireEvent.change(await screen.findByLabelText('Address mode of Storage NAS · NIC 2'), {
      target: { value: 'static' },
    });
    expect(stored('nas')?.details?.host_ifaces).toEqual({ 'nic-1': { mode: 'static', ip: '192.168.1.90' } });
    expect(stored('nas')?.details?.model).toBe('DS923+');
    expect(stored('nas')?.details?.address_mode).toBeUndefined();
  });

  it('removes the mode when a device goes back to auto', async () => {
    act(() =>
      useBuilderStore.setState({
        hardwareNodes: [
          router,
          { ...nas, details: { model: 'DS923+', address_mode: 'none' } },
          coreSwitch,
        ],
      }),
    );
    fireEvent.change(await screen.findByLabelText('Address mode of Storage NAS'), {
      target: { value: 'auto' },
    });
    expect(stored('nas')?.details).toEqual({ model: 'DS923+' });
  });

  it('adds a reservation to the plan of the network', async () => {
    await openNetworks();
    reserve('192.168.1.40', ' Printer ');
    expect(stored('router')?.details?.address_plan?.lan?.reservations).toEqual([
      { ip: '192.168.1.40', label: 'Printer' },
    ]);
  });

  it('refuses a reservation inside the DHCP pool', async () => {
    await openNetworks();
    reserve('192.168.1.60', 'Printer');
    expect(screen.getByText('That address is inside the DHCP pool')).toBeInTheDocument();
    expect(stored('router')?.details?.address_plan).toBeUndefined();
  });

  it('writes a valid role range', async () => {
    await openNetworks();
    fireEvent.change(screen.getByLabelText('Switch range start'), { target: { value: '10' } });
    fireEvent.change(screen.getByLabelText('Switch range end'), { target: { value: '19' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply ranges' }));
    expect(stored('router')?.details?.address_plan).toEqual({
      lan: { ranges: { switch: { start: 10, end: 19 } } },
    });
  });

  it('refuses a range that ends before it starts', async () => {
    await openNetworks();
    fireEvent.change(screen.getByLabelText('Switch range start'), { target: { value: '30' } });
    fireEvent.change(screen.getByLabelText('Switch range end'), { target: { value: '20' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply ranges' }));
    expect(screen.getByText('End is empty, or 30 to 65534')).toBeInTheDocument();
    expect(stored('router')?.details?.address_plan).toBeUndefined();
  });

  it('resets a network to the defaults by removing its plan', async () => {
    act(() =>
      useBuilderStore.setState({
        hardwareNodes: [
          { ...router, details: { dhcp_enabled: true, address_plan: { lan: { host_block: 8 } } } },
          nas,
          coreSwitch,
        ],
      }),
    );
    await openNetworks();
    fireEvent.click(screen.getByRole('button', { name: 'Reset to defaults' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Reset' }));
    expect(stored('router')?.details).toEqual({ dhcp_enabled: true });
  });

  it('turns IPv6 on with a generated private prefix', async () => {
    await openNetworks();
    fireEvent.click(screen.getByRole('button', { name: 'Generate a private prefix' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Plan IPv6' }));
    const ipv6 = useBuilderStore.getState().buildSettings.ipv6;
    expect(ipv6?.enabled).toBe(true);
    expect(ipv6?.prefix).toMatch(/^fd[0-9a-f]{2}(:[0-9a-f]{1,4}){2}::\/48$/);
  });

  it('writes an IPv6 mode that differs from the default, and removes it again', async () => {
    act(() =>
      useBuilderStore.setState({
        buildSettings: { ipv6: { enabled: true, prefix: 'fd12:3456:789a::/48' } },
      }),
    );
    const select = await screen.findByLabelText('IPv6 mode of Storage NAS');
    fireEvent.change(select, { target: { value: 'slaac' } });
    expect(stored('nas')?.details?.ipv6_mode).toBe('slaac');
    fireEvent.change(screen.getByLabelText('IPv6 mode of Storage NAS'), {
      target: { value: 'static' },
    });
    expect(stored('nas')?.details).toEqual({ model: 'DS923+' });
  });

  it("shows a static device's mirrored IPv6 address and keeps only an address of the owner's own", async () => {
    act(() =>
      useBuilderStore.setState({
        buildSettings: { ipv6: { enabled: true, prefix: 'fd12:3456:789a::/48' } },
      }),
    );
    const input = await screen.findByLabelText('IPv6 address of Storage NAS');
    expect(input).toHaveValue('fd12:3456:789a::100');
    fireEvent.change(input, { target: { value: 'fd12:3456:789a::abc' } });
    fireEvent.blur(input);
    expect(stored('nas')?.details?.ipv6_address).toBe('fd12:3456:789a::abc');
    const edited = screen.getByLabelText('IPv6 address of Storage NAS');
    fireEvent.change(edited, { target: { value: 'fd12:3456:789a::100' } });
    fireEvent.blur(edited);
    expect(stored('nas')?.details).toEqual({ model: 'DS923+' });
  });

  it('changes nothing while a proposal is reviewed', async () => {
    act(() => useBuilderStore.setState({ proposalPreview: {} as ProposalPreviewState }));
    expect(await screen.findByLabelText('Address mode of Storage NAS')).toBeDisabled();
    expect(
      screen.getByText('A proposal is being reviewed. Apply or reject it to change addresses.'),
    ).toBeInTheDocument();
  });
});
