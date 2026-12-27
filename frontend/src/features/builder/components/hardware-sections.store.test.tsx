import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import type { Edge } from '@xyflow/react';
import type { HardwareNode } from '../../../types';

vi.mock('@/features/builder/api/builds', () => ({ buildApi: {} }));
vi.mock('@/features/builder/api/proposals', () => ({ proposalApi: {} }));

import { useBuilderStore } from '../store/builder-store';
import { HostInterfacesSection } from './host-interfaces-section';
import { PowerFields } from './power-fields';
import { StoragePoolsSection } from './storage-pools-section';

const stored = (id: string) => useBuilderStore.getState().hardwareNodes.find(node => node.id === id)!;

function Live({ id, as: Section }: { id: string; as: typeof HostInterfacesSection | typeof PowerFields }) {
  const node = useBuilderStore(state => state.hardwareNodes.find(entry => entry.id === id));
  return node ? <Section node={node} /> : null;
}

function load(nodes: HardwareNode[], edges: Edge[] = []) {
  useBuilderStore.getState().clearCurrentBuild();
  useBuilderStore.setState({ currentBuildId: 'b1', buildStatus: 'ready', hardwareNodes: nodes, edges });
}

describe('host interfaces on the builder store', () => {

  it('keeps the BMC while a cable is on it, and says why', () => {
    load(
      [
        { id: 'srv', type: 'server', name: 'Server', x: 0, y: 0, details: { bmc: true } },
        { id: 'sw', type: 'switch', name: 'Switch', x: 0, y: 0 },
      ],
      [{ id: 'e', source: 'sw', target: 'srv', sourceHandle: 'eth1', targetHandle: 'bmc' }],
    );
    render(<Live id="srv" as={HostInterfacesSection} />);
    fireEvent.click(screen.getByLabelText('Management port (BMC: IPMI, iDRAC, iLO)'));
    expect(stored('srv').details?.bmc).toBe(true);
    expect(screen.getByText('The BMC has a cable')).toBeInTheDocument();
  });

  it('asks for the address of a static interface first, and writes nothing until it is valid', () => {
    load([{ id: 'srv', type: 'server', name: 'Server', x: 0, y: 0, details: { nic_count: 2 } }]);
    render(<Live id="srv" as={HostInterfacesSection} />);
    fireEvent.change(screen.getByLabelText('Address mode of NIC 2'), { target: { value: 'static' } });
    expect(stored('srv').details?.host_ifaces).toBeUndefined();

    const address = screen.getByLabelText('Static address of NIC 2');
    fireEvent.change(address, { target: { value: 'nope' } });
    fireEvent.blur(address);
    expect(stored('srv').details?.host_ifaces).toBeUndefined();

    fireEvent.change(address, { target: { value: '10.0.20.5' } });
    fireEvent.blur(address);
    expect(stored('srv').details?.host_ifaces).toEqual({ 'nic-1': { mode: 'static', ip: '10.0.20.5' } });
  });
});

describe('power fields on the builder store', () => {
  it('refuses PoE while a power supply has a cable, and says why', () => {
    load(
      [
        { id: 'cam', type: 'device', name: 'Camera', x: 0, y: 0, details: {} },
        { id: 'wall', type: 'power_outlet', name: 'Wall', x: 0, y: 0 },
      ],
      [{ id: 'p', source: 'wall', target: 'cam', sourceHandle: 'pwr-out-0', targetHandle: 'pwr-in-0', data: { connection_type: 'power' } }],
    );
    render(<Live id="cam" as={PowerFields} />);
    fireEvent.click(screen.getByLabelText('Powered over Ethernet'));
    expect(stored('cam').details?.poe_powered).toBeUndefined();
    expect(screen.getByText('A power supply has a cable; remove it first')).toBeInTheDocument();
  });
});

describe('storage pools on the builder store', () => {
  it('removing a pool clears it from the guests that used it', () => {
    load([
      {
        id: 'nas',
        type: 'nas',
        name: 'NAS',
        x: 0,
        y: 0,
        details: { storage_pools: [{ id: 'tank', name: 'tank', layout: 'mirror', disks: ['a', 'b'] }] },
        internal_components: ['a', 'b'].map(id => ({ id, type: 'disk', name: id, details: { storage: 4000 } })),
        vms: [{ id: 'vm', name: 'Files', type: 'vm', status: 'running', details: { pool: 'tank', disk_gb: 50 } }],
      },
    ]);
    render(<StoragePoolsSection nodeId="nas" />);
    fireEvent.click(screen.getByRole('button', { name: /remove/i }));
    expect(stored('nas').details?.storage_pools).toBeUndefined();
    expect(stored('nas').vms?.[0].details).toEqual({ disk_gb: 50 });
  });
});
