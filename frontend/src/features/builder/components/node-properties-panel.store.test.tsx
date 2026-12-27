import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { HardwareNode } from '../../../types';

// Requests never answer: the panel's lists stay empty, the form is what is tested.
vi.mock('@/lib/api', () => ({
  api: { get: () => new Promise(() => {}) },
  ApiError: class ApiError extends Error {},
  authHeaders: () => ({}),
}));
vi.mock('@/features/builder/api/builds', () => ({ buildApi: {} }));
vi.mock('@/features/builder/api/proposals', () => ({ proposalApi: {} }));

import { useBuilderStore } from '../store/builder-store';
import { NodePropertiesPanel } from './node-properties-panel';

const nas: HardwareNode = {
  id: 'nas',
  type: 'nas',
  name: 'Storage NAS',
  ip: '192.168.1.100',
  x: 0,
  y: 0,
  details: { model: 'Synology DS923+', ram: 4, storage: 12000 },
};

// A router saved without the form's switches: the form shows DHCP on for it.
const router: HardwareNode = { id: 'router', type: 'router', name: 'Router', x: 0, y: 0, details: {} };

const stored = (id = 'nas') => useBuilderStore.getState().hardwareNodes.find(node => node.id === id);

// The form writes itself back to the store half a second after it changes. It
// changes when a device is selected too, and that write must carry the
// device's own values: selecting a device once wrote the empty form over it.
describe('NodePropertiesPanel on the builder store', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    useBuilderStore.getState().clearCurrentBuild();
    useBuilderStore.setState({ hardwareNodes: [nas, router], selectedNodeId: null });
    render(
      <QueryClientProvider client={new QueryClient()}>
        <NodePropertiesPanel />
      </QueryClientProvider>,
    );
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('leaves a device as it is when it is only selected', () => {
    act(() => useBuilderStore.getState().selectNode('nas'));
    act(() => vi.advanceTimersByTime(1000));

    expect(stored()).toBe(nas);
  });

  it('does not write the form defaults into a device that lacks them', () => {
    act(() => useBuilderStore.getState().selectNode('router'));
    act(() => vi.advanceTimersByTime(1000));

    expect(stored('router')).toBe(router);
  });

  it('saves an edit of the form to the selected device, and nothing else', () => {
    act(() => useBuilderStore.getState().selectNode('nas'));
    fireEvent.change(screen.getByDisplayValue('Storage NAS'), { target: { value: 'Backup NAS' } });
    act(() => vi.advanceTimersByTime(1000));

    expect(stored()).toMatchObject({ name: 'Backup NAS', ip: '192.168.1.100' });
    expect(stored()?.details).toEqual({ model: 'Synology DS923+', ram: 4, storage: 12000 });
  });

  it('keeps the chosen icon through the form write and removes only the icon on reset', () => {
    act(() => useBuilderStore.getState().selectNode('nas'));
    // Label and placeholder queries: role queries over the open picker compute
    // the accessible name of every icon button and time out under a full run.
    fireEvent.click(screen.getByLabelText('Icon'));
    fireEvent.change(screen.getByPlaceholderText('Search icons'), { target: { value: 'proxmox' } });
    fireEvent.click(screen.getByLabelText('Proxmox'));
    act(() => vi.advanceTimersByTime(1000));
    expect(stored()?.details).toEqual({ ...nas.details, icon: 'proxmox' });

    fireEvent.change(screen.getByDisplayValue('Storage NAS'), { target: { value: 'Backup NAS' } });
    act(() => vi.advanceTimersByTime(1000));
    expect(stored()).toMatchObject({ name: 'Backup NAS', details: { icon: 'proxmox' } });

    fireEvent.click(screen.getByLabelText('Icon'));
    fireEvent.click(screen.getByText('Use default icon'));
    act(() => vi.advanceTimersByTime(1000));
    expect(stored()?.details).toEqual(nas.details);
  });

  it('keeps the current address when a device is made static', () => {
    act(() => useBuilderStore.getState().selectNode('nas'));
    fireEvent.change(screen.getByLabelText('Address mode'), { target: { value: 'static' } });
    act(() => vi.advanceTimersByTime(1000));

    expect(stored()?.ip).toBe('192.168.1.100');
    expect(stored()?.details).toEqual({ ...nas.details, address_mode: 'static' });
  });

  it('lets the address be typed in static mode only', () => {
    act(() => useBuilderStore.getState().selectNode('nas'));
    const ip = screen.getByLabelText('IP address');
    expect(ip).toHaveAttribute('readonly');

    fireEvent.change(screen.getByLabelText('Address mode'), { target: { value: 'static' } });
    expect(ip).not.toHaveAttribute('readonly');
    fireEvent.change(ip, { target: { value: '192.168.1.40' } });
    act(() => vi.advanceTimersByTime(1000));

    expect(stored()).toMatchObject({ ip: '192.168.1.40', details: { address_mode: 'static' } });
  });

  it('gives up the address for DHCP, and auto removes the mode again', () => {
    act(() => useBuilderStore.getState().selectNode('nas'));
    fireEvent.change(screen.getByLabelText('Address mode'), { target: { value: 'dhcp' } });
    act(() => vi.advanceTimersByTime(1000));

    expect(stored()?.ip).toBe('');
    expect(stored()?.details).toEqual({ ...nas.details, address_mode: 'dhcp' });

    fireEvent.change(screen.getByLabelText('Address mode'), { target: { value: 'auto' } });
    act(() => vi.advanceTimersByTime(1000));
    expect(stored()?.details).toEqual(nas.details);
  });

  it('leaves a device with a mode as it is when it is only selected', () => {
    const camera: HardwareNode = {
      id: 'camera', type: 'iot', name: 'Camera', x: 0, y: 0, details: { address_mode: 'none' },
    };
    act(() => useBuilderStore.setState({ hardwareNodes: [nas, router, camera] }));
    act(() => useBuilderStore.getState().selectNode('camera'));
    act(() => vi.advanceTimersByTime(1000));

    expect(stored('camera')).toBe(camera);
    expect(screen.getByLabelText('Address mode')).toHaveValue('none');
  });

  it('has no address mode for a router', () => {
    act(() => useBuilderStore.getState().selectNode('router'));

    expect(screen.queryByLabelText('Address mode')).toBeNull();
    expect(screen.getByLabelText('IP address')).not.toHaveAttribute('readonly');
  });

  it('gives the Internet node no address and at most 16 ports', () => {
    act(() => {
      useBuilderStore.getState().addHardware({ id: 'net', type: 'internet', name: 'Internet', x: 0, y: 0, details: { ports: 2 } });
      useBuilderStore.getState().selectNode('net');
    });

    expect(screen.queryByLabelText('IP address')).toBeNull();
    expect(screen.queryByText('Advanced network settings')).toBeNull();
    expect(screen.getByLabelText('Number of ports')).toHaveAttribute('max', '16');
  });

  it('offers one failure view, which starts the blast radius of the device', () => {
    act(() => useBuilderStore.getState().selectNode('router'));

    const buttons = screen.getAllByRole('button', { name: 'What if this fails?' });
    expect(buttons).toHaveLength(1);
    fireEvent.click(buttons[0]);
    expect(useBuilderStore.getState().blastRadius).toEqual({ nodeId: 'router' });
  });

  it('does not carry a pending static interface or a PoE note to the next selected device', () => {
    const server = (id: string): HardwareNode => ({ id, type: 'server', name: id, x: 0, y: 0, details: { nic_count: 2 } });
    act(() =>
      useBuilderStore.setState({
        hardwareNodes: [server('a'), server('b'), { id: 'ups', type: 'ups', name: 'UPS', x: 0, y: 0 }],
        edges: [
          { id: 'p', source: 'ups', sourceHandle: 'pwr-out-0', target: 'a', targetHandle: 'pwr-in-0', data: { connection_type: 'power' } },
        ],
        buildStatus: 'ready',
      }),
    );
    act(() => useBuilderStore.getState().selectNode('a'));
    fireEvent.change(screen.getByLabelText('Address mode of NIC 2'), { target: { value: 'static' } });
    fireEvent.click(screen.getByLabelText('Powered over Ethernet'));
    expect(screen.getByLabelText('Static address of NIC 2')).toBeInTheDocument();
    expect(screen.getByText('A power supply has a cable; remove it first')).toBeInTheDocument();

    act(() => useBuilderStore.getState().selectNode('b'));
    expect(screen.queryByLabelText('Static address of NIC 2')).toBeNull();
    expect(screen.queryByText('A power supply has a cable; remove it first')).toBeNull();
  });
});
