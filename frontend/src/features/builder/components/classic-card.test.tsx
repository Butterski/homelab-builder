import { afterEach, describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ClassicCard } from './classic-card';

// What React Flow's store tells a card: where the view is and what it measured.
const flow = vi.hoisted(() => ({
  state: {
    nodeLookup: new Map<string, unknown>(),
    edges: [] as unknown[],
    transform: [0, 0, 1] as [number, number, number],
    width: 0,
    height: 0,
  },
}));

afterEach(() => {
  flow.state = { nodeLookup: new Map(), edges: [], transform: [0, 0, 1], width: 0, height: 0 };
});

vi.mock('@xyflow/react', () => ({
  useReactFlowStoreApi: () => {
    const store = { getState: () => flow.state, subscribe: () => () => {} };
    return { nodesStore: store, viewportStore: store };
  },
  Handle: ({ id, title, style }: { id?: string; title?: string; style?: React.CSSProperties }) => (
    <div data-testid="handle" data-handle-id={id} title={title} style={style} />
  ),
  Position: {
    Left: 'left',
    Right: 'right',
    Top: 'top',
    Bottom: 'bottom',
  },
}));

vi.mock('../lib/node-internals', () => ({
  useBatchedNodeInternals: () => vi.fn(),
  connectionCount: () => 0,
}));

// What a card reads from the builder store.
vi.mock('../store/builder-store', () => ({
  useBuilderStore: (selector: (state: unknown) => unknown) =>
    selector({
      validationIssues: [],
      proposalPreview: null,
    }),
}));

describe('ClassicCard IP and pool display', () => {
  it('shows assigned IP for IoT node without model and hides pool row', () => {
    render(
      <ClassicCard
        id="iot-1"
        selected={false}
        data={{
          label: 'IoT Sensor',
          type: 'iot',
          ip: '192.168.1.200',
          details: {},
          vms: [],
          internal_components: [],
        }}
        dragging={false}
        draggable
        selectable
        deletable
        zIndex={1}
        type="hardware"
        positionAbsoluteX={0}
        positionAbsoluteY={0}
        isConnectable
      />,
    );

    expect(screen.getByText('IP:')).toBeInTheDocument();
    expect(screen.getByText('192.168.1.200')).toBeInTheDocument();
    expect(screen.queryByText('Pool:')).not.toBeInTheDocument();
  });

  it('shows pool row for computer node types', () => {
    render(
      <ClassicCard
        id="pc-1"
        selected={false}
        data={{
          label: 'Workstation',
          type: 'pc',
          ip: '192.168.1.160',
          details: {},
          vms: [],
          internal_components: [],
        }}
        dragging={false}
        draggable
        selectable
        deletable
        zIndex={1}
        type="hardware"
        positionAbsoluteX={0}
        positionAbsoluteY={0}
        isConnectable
      />,
    );

    expect(screen.getByText('IP:')).toBeInTheDocument();
    expect(screen.getByText('192.168.1.160')).toBeInTheDocument();
    expect(screen.getByText('Pool:')).toBeInTheDocument();
    expect(screen.getByText(/192\.168\.1\.161/)).toBeInTheDocument();
  });
});

describe('ClassicCard gaming cards', () => {
  const card = (data: Record<string, unknown>) => (
    <ClassicCard
      id="node-1"
      selected={false}
      data={{ vms: [], internal_components: [], ...data } as never}
      dragging={false}
      draggable
      selectable
      deletable
      zIndex={1}
      type="hardware"
      positionAbsoluteX={0}
      positionAbsoluteY={0}
      isConnectable
    />
  );

  it('shows seats and the table switch on a LAN table, and no address of its own', () => {
    render(
      card({
        label: 'Table A',
        type: 'lan_table',
        details: { seats: 12, seat_watts: 350, switch_ports: 16, switch_speed: '2.5 GbE' },
      }),
    );

    expect(screen.getByText('LAN Table')).toBeInTheDocument();
    expect(screen.getByText('Seats:')).toBeInTheDocument();
    expect(screen.getByText('12')).toBeInTheDocument();
    expect(screen.getByText('16-port 2.5 GbE')).toBeInTheDocument();
    // The seats take leases; the table itself is never "unassigned".
    expect(screen.getByText('DHCP')).toBeInTheDocument();
    expect(screen.queryByText('unassigned')).not.toBeInTheDocument();
  });

  it('shows a console as a networked device', () => {
    render(card({ label: 'PS5', type: 'console', ip: '192.168.1.30', details: {} }));

    expect(screen.getByText('Console')).toBeInTheDocument();
    expect(screen.getByText('192.168.1.30')).toBeInTheDocument();
    expect(screen.queryByText('Pool:')).not.toBeInTheDocument();
  });

  it('shows the DHCP pool on the gateway that hands out the leases', () => {
    render(
      card({
        label: 'Router',
        type: 'router',
        ip: '192.168.1.1',
        details: {
          dhcp_pool: { start: '192.168.1.50', end: '192.168.1.149', size: 100, clients: 80 },
        },
      }),
    );

    expect(screen.getByText('DHCP:')).toBeInTheDocument();
    expect(screen.getByText('.50-.149')).toBeInTheDocument();
    expect(screen.getByTitle('100 addresses, 80 expected')).toBeInTheDocument();
  });
});

describe('ClassicCard address modes and router services', () => {
  const card = (data: Record<string, unknown>) => (
    <ClassicCard
      id="node-1"
      selected={false}
      data={{ vms: [], internal_components: [], onOpenVirtualNetwork: () => {}, ...data } as never}
      dragging={false}
      draggable
      selectable
      deletable
      zIndex={1}
      type="hardware"
      positionAbsoluteX={0}
      positionAbsoluteY={0}
      isConnectable
    />
  );

  it('names the mode of a device that has no fixed address', () => {
    const { unmount } = render(
      card({ label: 'TV', type: 'iot', details: { address_mode: 'dhcp' } }),
    );
    expect(screen.getByText('DHCP')).toBeInTheDocument();
    expect(screen.queryByText('unassigned')).not.toBeInTheDocument();
    unmount();

    render(card({ label: 'Desk Switch', type: 'switch', details: { address_mode: 'none' } }));
    expect(screen.getByText('No address')).toBeInTheDocument();
  });

  it('names the mode of a guest that has no fixed address', () => {
    render(
      card({
        label: 'Server',
        type: 'server_v2',
        ip: '192.168.1.100',
        details: {},
        vms: [
          { id: 'a', name: 'Plex', type: 'vm', status: 'running', details: { address_mode: 'dhcp' } },
          { id: 'b', name: 'Bridge', type: 'vm', status: 'running', details: { address_mode: 'none' } },
        ],
      }),
    );

    expect(screen.getByText('DHCP')).toBeInTheDocument();
    expect(screen.getByText('No address')).toBeInTheDocument();
    expect(screen.queryByText('no IP')).not.toBeInTheDocument();
  });

  it('counts the guests of a host by kind, once', () => {
    render(
      card({
        label: 'Proxmox host',
        type: 'server_v2',
        ip: '192.168.1.150',
        details: {},
        vms: [
          { id: 'a', name: 'web01', type: 'vm', status: 'running', ip: '192.168.1.151' },
          { id: 'b', name: 'dns01', type: 'lxc', status: 'running', ip: '192.168.1.152' },
        ],
      }),
    );

    expect(screen.getByText('1 VM, 1 LXC container')).toBeInTheDocument();
    expect(screen.queryByText(/\d+ VMs/)).not.toBeInTheDocument();
  });

  it('leaves out the DHCP row of a pool with no addresses', () => {
    render(card({ label: 'Router', type: 'router', ip: '192.168.1.1', details: { dhcp_pool: { start: '', end: '', size: 0, clients: 0 } } }));

    expect(screen.queryByText('DHCP:')).not.toBeInTheDocument();
  });

  it('lists the services of a router without the parts of a compute host', () => {
    render(
      card({
        label: 'Router',
        type: 'router',
        ip: '192.168.1.1',
        // Specs from the catalog are no capacity for guests.
        details: { ram: 1, storage: 1 },
        vms: [
          { id: 'wg', name: 'WireGuard', type: 'container', status: 'running', ip: '192.168.1.1', ram_mb: 4096 },
          { id: 'ab', name: 'adblock-fast', type: 'container', status: 'running', ip: '192.168.1.1' },
        ],
      }),
    );

    expect(screen.getByText('2 services')).toBeInTheDocument();
    expect(screen.getByText('WireGuard')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Open virtual network/ })).not.toBeInTheDocument();
    expect(document.querySelector('.hardware-node-danger')).toBeNull();
  });
});

describe('ClassicCard handles', () => {
  const card = (data: Record<string, unknown>) => (
    <ClassicCard
      id="node-1"
      selected={false}
      data={{ vms: [], internal_components: [], ...data } as never}
      dragging={false}
      draggable
      selectable
      deletable
      zIndex={1}
      type="hardware"
      positionAbsoluteX={0}
      positionAbsoluteY={0}
      isConnectable
    />
  );
  const handleIds = () =>
    screen.getAllByTestId('handle').map(handle => handle.getAttribute('data-handle-id'));

  it('gives a device one power input per power supply', () => {
    render(card({ label: 'Storage', type: 'pc', details: { psu_count: 2 } }));

    expect(handleIds()).toEqual(['target-0', 'eth0', 'pwr-in-0', 'pwr-in-1']);
    expect(screen.getByTitle('PSU 2')).toBeInTheDocument();
  });

  it('draws no power handle in simple mode', () => {
    // The canvas hands the mode to every card in its data.
    render(card({ label: 'Storage', type: 'pc', details: { psu_count: 2 }, simpleMode: true }));

    expect(handleIds()).toEqual(['target-0', 'eth0']);
  });

  it('gives a server with two power supplies two power inputs next to its ports', () => {
    render(card({ label: 'Server', type: 'server_v2', details: { psu_count: 2 } }));

    const ids = handleIds();
    expect(ids).toContain('pwr-in-0');
    expect(ids).toContain('pwr-in-1');
    expect(ids).not.toContain('pwr-in-2');
    expect(ids).toContain('target-0');
  });

  it('gives a UPS sockets and a power input but no network port', () => {
    render(card({ label: 'UPS', type: 'ups', details: {} }));

    const ids = handleIds();
    expect(ids).toEqual(['pwr-in-0', 'pwr-out-0', 'pwr-out-1', 'pwr-out-2', 'pwr-out-3', 'pwr-out-4', 'pwr-out-5']);
    expect(ids).not.toContain('target-0');
    expect(ids).not.toContain('eth0');
    // No load is known before the first save.
    expect(screen.getByText('Load:')).toBeInTheDocument();
    expect(screen.getByText('—/6')).toBeInTheDocument();
  });

  it('shows the load a UPS carries and marks it when over capacity', () => {
    render(
      card({
        label: 'UPS',
        type: 'ups',
        details: { power_load: { load_w: 1150, capacity_w: 900, sockets_used: 6, sockets: 6 } },
      }),
    );

    expect(screen.getByText('1150/900 W')).toHaveClass('text-destructive');
    expect(screen.getByText('6/6')).toBeInTheDocument();
  });

  it('colours a router port by its role and names it in the title', () => {
    render(
      card({
        label: 'Router',
        type: 'router',
        details: {
          ports: 2,
          port_config: { eth1: { role: 'dmz', address: '172.16.0.1/30', comment: 'lab' } },
        },
      }),
    );

    const port = screen.getByTitle('eth1 · DMZ · 172.16.0.1/30 · lab');
    expect(port.style.getPropertyValue('--node-accent')).toBe('#f97316');
    expect(screen.getByTitle('eth0').style.getPropertyValue('--node-accent')).toBe('');
  });
});

describe('ClassicCard zoomed out', () => {
  const card = (data: Record<string, unknown>) => (
    <ClassicCard
      id="sw-1"
      selected={false}
      data={{ vms: [], internal_components: [], ...data } as never}
      dragging={false}
      draggable
      selectable
      deletable
      zIndex={1}
      type="hardware"
      positionAbsoluteX={0}
      positionAbsoluteY={0}
      isConnectable
    />
  );
  const measured = { measured: { width: 260, height: 180 }, internals: { positionAbsolute: { x: 0, y: 0 } } };

  it('draws only the frame and name, at the size it was measured, with every handle', () => {
    const device = { label: 'Core switch', type: 'switch', ip: '10.0.0.2', details: { ports: 8 } };
    flow.state = { nodeLookup: new Map([['sw-1', measured]]), edges: [], transform: [0, 0, 1], width: 1600, height: 1000 };
    const { container, rerender } = render(card(device));
    flow.state = { ...flow.state, transform: [0, 0, 0.2] };
    rerender(card({ ...device }));

    expect(screen.getByText(/core switch/i)).toBeInTheDocument();
    expect(screen.queryByText('10.0.0.2')).not.toBeInTheDocument();
    const shell = container.querySelector('.hardware-node-far') as HTMLElement;
    expect(shell.style.width).toBe('260px');
    expect(shell.style.height).toBe('180px');
    // Cables keep their ends: the handles are those of the full card.
    expect(screen.getAllByTestId('handle').map(handle => handle.getAttribute('data-handle-id'))).toEqual([
      'target-0', 'eth0', 'eth1', 'eth2', 'eth3', 'eth4', 'eth5', 'eth6', 'eth7', 'pwr-in-0',
    ]);
  });

  it('does not take over the size of the front panel it replaces', () => {
    flow.state = { nodeLookup: new Map([['sw-1', measured]]), edges: [], transform: [0, 0, 0.2], width: 1600, height: 1000 };
    const { container } = render(card({ label: 'Core switch', type: 'switch', ip: '10.0.0.2', details: { ports: 8 } }));
    expect((container.querySelector('.hardware-node-far') as HTMLElement).style.width).toBe('220px');
  });

  it('draws a card off the screen far and one on it in full', () => {
    const offScreen = { ...measured, internals: { positionAbsolute: { x: 5000, y: 0 } } };
    flow.state = { nodeLookup: new Map([['sw-1', offScreen]]), edges: [], transform: [0, 0, 1], width: 1600, height: 1000 };
    const { container, unmount } = render(card({ label: 'Edge switch', type: 'switch', ip: '10.0.0.3', details: { ports: 8 } }));
    expect(container.querySelector('.hardware-node-far')).not.toBeNull();
    unmount();

    flow.state = { nodeLookup: new Map([['sw-1', measured]]), edges: [], transform: [0, 0, 1], width: 1600, height: 1000 };
    render(card({ label: 'Edge switch', type: 'switch', ip: '10.0.0.3', details: { ports: 8 } }));
    expect(screen.getByText('10.0.0.3')).toBeInTheDocument();
  });
});

describe('ClassicCard power telemetry', () => {
  const card = (data: Record<string, unknown>) => (
    <ClassicCard
      id="node-1"
      selected={false}
      data={{ vms: [], internal_components: [], ...data } as never}
      dragging={false}
      draggable
      selectable
      deletable
      zIndex={1}
      type="hardware"
      positionAbsoluteX={0}
      positionAbsoluteY={0}
      isConnectable
    />
  );

  it('shows the runtime of a UPS', () => {
    render(
      card({
        label: 'UPS',
        type: 'ups',
        details: {
          power_load: { load_w: 180, capacity_w: 900, sockets_used: 2, sockets: 6, runtime_min: 33.7 },
        },
      }),
    );
    expect(screen.getByText('~33.7 min')).toBeInTheDocument();
  });

  it('shows the PoE load of a switch and the PoE power of a camera', () => {
    const { unmount } = render(
      card({
        label: 'PoE switch',
        type: 'switch',
        details: {
          ports: 8,
          poe_budget_w: 64,
          poe_load: { load_w: 75, budget_w: 64, ports: 3 },
          port_config: { eth6: { poe: 'off' }, eth7: { poe: 'off' } },
        },
      }),
    );
    expect(screen.getByText('75/64 W')).toBeInTheDocument();
    // A port without a setting supplies PoE; the two set to off do not.
    expect(screen.getByText('6 of 8')).toBeInTheDocument();
    unmount();
    render(card({ label: 'Cam', type: 'device', details: { category: 'camera', poe_powered: true } }));
    expect(screen.getByText('PoE')).toBeInTheDocument();
  });

  it('shows the line speed only while the canvas marks the node as the WAN device', () => {
    const details = { uplink_down_mbps: 300, uplink_up_mbps: 50 };
    const { unmount } = render(card({ label: 'Router', type: 'router', details, isLine: true }));
    expect(screen.getByText('Line:')).toBeInTheDocument();
    unmount();

    // The cable to the Internet now ends on a modem: the router keeps stale speeds.
    render(card({ label: 'Router', type: 'router', details, isLine: false }));
    expect(screen.queryByText('Line:')).not.toBeInTheDocument();
  });
});
