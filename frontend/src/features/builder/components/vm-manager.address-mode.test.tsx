import { beforeEach, expect, it } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { useBuilderStore } from '../store/builder-store';
import { VMManager } from './vm-manager';

const guest = () => useBuilderStore.getState().hardwareNodes[0].vms![0];

beforeEach(() => {
  useBuilderStore.getState().clearCurrentBuild();
  act(() => useBuilderStore.getState().addHardware({
    id: 'host', type: 'server_v2', name: 'Host', x: 0, y: 0,
    vms: [{
      id: 'guest', name: 'Media', type: 'container', status: 'running', ip: '192.168.1.101',
      details: { disk_gb: 24 },
    }],
  }));
  render(<VMManager nodeId="host" />);
});

it('keeps the address a guest has when it is made static', () => {
  fireEvent.click(screen.getByRole('button', { name: 'Edit Media' }));
  fireEvent.change(screen.getByRole('combobox', { name: 'Address mode' }), {
    target: { value: 'static' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));

  expect(guest()).toMatchObject({ ip: '192.168.1.101' });
  expect(guest().details).toEqual({
    disk_gb: 24,
    address_mode: 'static',
    static_ip: '192.168.1.101',
  });
});

it('saves a static guest only with a valid address', () => {
  fireEvent.click(screen.getByRole('button', { name: 'Edit Media' }));
  fireEvent.change(screen.getByRole('combobox', { name: 'Address mode' }), {
    target: { value: 'static' },
  });
  fireEvent.change(screen.getByRole('textbox', { name: 'IP address' }), {
    target: { value: '192.168.1.300' },
  });
  expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();

  fireEvent.change(screen.getByRole('textbox', { name: 'IP address' }), {
    target: { value: '192.168.1.60' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  expect(guest()).toMatchObject({
    ip: '192.168.1.60',
    details: { address_mode: 'static', static_ip: '192.168.1.60' },
  });
});

it('gives up the fixed address for DHCP, and auto removes the mode again', () => {
  act(() => useBuilderStore.getState().updateVM('host', 'guest', {
    details: { disk_gb: 24, address_mode: 'static', static_ip: '192.168.1.60' },
  }));
  fireEvent.click(screen.getByRole('button', { name: 'Edit Media' }));
  fireEvent.change(screen.getByRole('combobox', { name: 'Address mode' }), {
    target: { value: 'dhcp' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));

  expect(guest().ip).toBeUndefined();
  expect(guest().details).toEqual({ disk_gb: 24, address_mode: 'dhcp' });
  expect(screen.getByText('DHCP')).toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', { name: 'Edit Media' }));
  fireEvent.change(screen.getByRole('combobox', { name: 'Address mode' }), {
    target: { value: 'auto' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  expect(guest().details).toEqual({ disk_gb: 24 });
});

it('adds a guest without an address of its own', () => {
  fireEvent.click(screen.getByRole('button', { name: 'Add a guest' }));
  fireEvent.change(screen.getByPlaceholderText('e.g. nginx'), { target: { value: 'Bridge' } });
  fireEvent.change(screen.getByRole('combobox', { name: 'Address mode' }), {
    target: { value: 'none' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Add container' }));

  const added = useBuilderStore.getState().hardwareNodes[0].vms!.find(vm => vm.name === 'Bridge');
  expect(added?.ip).toBeUndefined();
  expect(added?.details).toEqual({ address_mode: 'none' });
});

it('gives a container its own LAN address with macvlan, and takes it back', () => {
  fireEvent.click(screen.getByRole('button', { name: 'Edit Media' }));
  fireEvent.change(screen.getByRole('combobox', { name: 'Network' }), {
    target: { value: 'macvlan' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  expect(guest().details).toEqual({ disk_gb: 24, container_network: 'macvlan' });

  fireEvent.click(screen.getByRole('button', { name: 'Edit Media' }));
  expect(screen.getByRole('combobox', { name: 'Network' })).toHaveValue('macvlan');
  fireEvent.change(screen.getByRole('combobox', { name: 'Network' }), {
    target: { value: 'host' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  expect(guest().details).toEqual({ disk_gb: 24 });
});

it('drops macvlan when a container becomes a virtual machine', () => {
  act(() => useBuilderStore.getState().updateVM('host', 'guest', {
    details: { disk_gb: 24, container_network: 'macvlan' },
  }));
  fireEvent.click(screen.getByRole('button', { name: 'Edit Media' }));
  fireEvent.change(screen.getByRole('combobox', { name: 'Type' }), { target: { value: 'vm' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));

  expect(guest().type).toBe('vm');
  expect(guest().details).toEqual({ disk_gb: 24 });
});
