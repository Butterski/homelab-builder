import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { Edge } from '@xyflow/react';
import type { HardwareNode as Device, HardwareSpec, HardwareType } from '../../../types';
import { HardwareNode } from './hardware-node';
import { mountOf, panelHandles, stripRect, unitsRect } from '../lib/rack/geometry';
import { DeviceFace } from './rack-art';
import { panelGeometry, portInfoOf, shelvedDevices } from './rack-art-data';

const flow = vi.hoisted(() => ({ zoom: 1 }));

afterEach(() => {
  flow.zoom = 1;
});

// A Handle reports where it is put and on which side, as React Flow reads it.
vi.mock('@xyflow/react', () => ({
  useStore: (selector: (state: unknown) => unknown) =>
    selector({ nodeLookup: new Map(), edges: [], transform: [0, 0, flow.zoom], width: 0, height: 0 }),
  Handle: ({
    id,
    position,
    style,
    className,
    title,
  }: {
    id?: string;
    position?: string;
    style?: React.CSSProperties;
    className?: string;
    title?: string;
  }) => <div data-testid="handle" data-handle-id={id} data-position={position} className={className} style={style} title={title} />,
  Position: { Left: 'left', Right: 'right', Top: 'top', Bottom: 'bottom' },
}));

vi.mock('../lib/node-internals', () => ({
  useBatchedNodeInternals: () => vi.fn(),
  connectionCount: () => 0,
}));

vi.mock('../store/builder-store', () => ({
  useBuilderStore: (selector: (state: unknown) => unknown) => selector({ validationIssues: [], proposalPreview: null, tags: [] }),
}));

function mounted(type: HardwareType, details: HardwareSpec, extra: Record<string, unknown> = {}) {
  return render(
    <HardwareNode
      id="dev"
      parentId="rack"
      selected={false}
      data={{ label: 'Core switch', type, details, vms: [], internal_components: [], rackWidth: 19, ...extra }}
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
}

const handles = () =>
  screen.getAllByTestId('handle').map(handle => ({
    id: handle.dataset.handleId,
    side: handle.dataset.position,
    x: parseFloat(handle.style.left),
    y: parseFloat(handle.style.top),
  }));

describe('a mounted device', () => {
  const details: HardwareSpec = { rack_position: 3, ports: 8 };

  it('is a front panel exactly the size of its units, with its handles where panelHandles puts them', () => {
    const { container } = mounted('switch', details, { cabled: 'eth1,target-0' });
    const rect = unitsRect({ width: 19 }, ['front'], { slot: 0, units: 1, face: 'front', half: null });
    const panel = container.querySelector('.rack-panel') as HTMLElement;
    expect(panel.style.width).toBe(`${rect.width}px`);
    expect(panel.style.height).toBe(`${rect.height}px`);
    expect(container.querySelector('.react-flow__node-hardware, .hardware-node-card')).toBeNull();

    const expected = panelHandles('switch', details, mountOf('switch', details), rect).map(handle => ({
      id: handle.id,
      side: handle.side,
      x: handle.x,
      y: handle.y,
    }));
    expect(handles()).toEqual(expected);
    // The uplink on the left ear, the power inlet on the right one, the ports along the bottom.
    expect(handles().find(handle => handle.id === 'target-0')).toMatchObject({ side: 'left', x: 0 });
    expect(handles().find(handle => handle.id === 'pwr-in-0')).toMatchObject({ side: 'right', x: rect.width });
    expect(handles().filter(handle => handle.side === 'bottom')).toHaveLength(8);
    // Every port and inlet is drawn under its handle, and the cabled ones are lit.
    expect(container.querySelectorAll('.rack-panel-port')).toHaveLength(8);
    expect(container.querySelectorAll('.rack-panel-inlet')).toHaveLength(2);
    expect(container.querySelector('.rack-panel-port.is-cabled')?.getAttribute('title')).toBe('eth1');
    expect(container.querySelector('.rack-panel-inlet.is-cabled')?.getAttribute('title')).toBe('Uplink');
    expect(screen.getAllByTestId('handle').filter(handle => handle.classList.contains('is-cabled'))).toHaveLength(2);
  });

  it('gives each port a handle as wide as the room to the next one, so neighbours never overlap', () => {
    mounted('switch', { rack_position: 0, ports: 24 });
    const ports = screen.getAllByTestId('handle').filter(handle => handle.dataset.position === 'bottom');
    const pitch = parseFloat(ports[1].style.left) - parseFloat(ports[0].style.left);
    for (const port of ports) {
      expect(parseFloat(port.style.width)).toBeLessThan(pitch);
      expect(parseFloat(port.style.width)).toBeGreaterThanOrEqual(10);
    }
  });

  it('has no power handles in simple mode', () => {
    mounted('switch', details, { simpleMode: true });
    expect(handles().some(handle => handle.id?.startsWith('pwr-'))).toBe(false);
    expect(handles().some(handle => handle.id === 'target-0')).toBe(true);
  });

  it('puts both inputs on the outer ear of a half-width panel', () => {
    mounted('minipc', { rack_position: 0, rack_half: 'right' });
    const rect = unitsRect({ width: 19 }, ['front'], { slot: 0, units: 1, face: 'front', half: 'right' });
    for (const id of ['target-0', 'pwr-in-0']) {
      expect(handles().find(handle => handle.id === id)).toMatchObject({ side: 'right', x: rect.width });
    }
  });

  it('gives a half-width panel of a 10-inch rack to its name, smaller when it is long, whole on hover', () => {
    const { container, unmount } = mounted('sbc', { rack_position: 0, rack_half: 'left' }, { rackWidth: 10, ip: '192.168.1.40' });
    const panel = container.querySelector('.rack-panel') as HTMLElement;
    expect(parseFloat(panel.style.width)).toBeLessThan(100);
    expect(container.querySelector('.rack-panel-icon')).toBeNull();
    expect(screen.getByText('Core switch')).toHaveClass('rack-panel-name');
    expect(container.querySelector('.rack-panel-text')).toHaveClass('is-long-name');
    expect(panel.title).toBe('Core switch · 192.168.1.40');
    expect(screen.queryByText('192.168.1.40')).toBeNull();
    unmount();

    const short = mounted('sbc', { rack_position: 0, rack_half: 'left' }, { rackWidth: 10, label: 'Pi 5 A' });
    expect(short.container.querySelector('.rack-panel-text')).not.toHaveClass('is-long-name');
  });

  it('is a vertical strip at the side, powered at the top, sockets facing the equipment', () => {
    const strip = { rack_position: 0, rack_mount: 'side', rack_side: 'left', rack_units: 12, outlets: 4 } as const;
    const { container } = mounted('pdu', strip);
    const rect = stripRect({ width: 19 }, ['front'], { slot: 0, units: 12, face: 'front', side: 'left' });
    const element = container.querySelector('.rack-strip') as HTMLElement;
    expect(element.style.width).toBe(`${rect.width}px`);
    expect(element.style.height).toBe(`${rect.height}px`);
    expect(element.title).toBe('Core switch');
    // Equipment, not a cable: its name at the top end and a socket per outlet.
    expect(element.querySelector('.rack-strip-name')).toHaveTextContent('Core switch');
    expect(element.querySelectorAll('.rack-strip-socket')).toHaveLength(4);
    expect(handles().find(handle => handle.id === 'pwr-in-0')).toMatchObject({ side: 'top' });
    expect(handles().filter(handle => handle.id?.startsWith('pwr-out-'))).toHaveLength(4);
    for (const socket of handles().filter(handle => handle.id?.startsWith('pwr-out-'))) {
      expect(socket).toMatchObject({ side: 'right', x: rect.width });
    }
  });

  it('gives the drive bays only the room the name leaves, and counts the rest', () => {
    const disks = Array.from({ length: 24 }, (_, i) => ({ id: `d${i}`, type: 'disk', name: `Disk ${i}`, details: {} }));
    const { container } = mounted(
      'nas',
      { rack_position: 0, rack_units: 2 },
      { label: 'TrueNAS Supermicro', internal_components: disks, ip: '192.168.1.100' },
    );
    const text = container.querySelector('.rack-panel-text') as HTMLElement;
    const bays = container.querySelector('.rack-panel-bays') as HTMLElement;
    const panel = container.querySelector('.rack-panel') as HTMLElement;
    // The text ends where the bays begin, with a gap: nothing is painted over the name.
    expect(parseFloat(text.style.right)).toBeGreaterThanOrEqual(parseFloat(bays.style.right) + parseFloat(bays.style.width));
    // Icon, gap and name fit between the ear and the bays.
    expect(parseFloat(text.style.left) + 22 + 'TrueNAS Supermicro'.length * 14 * 0.56).toBeLessThanOrEqual(
      parseFloat(panel.style.width) - parseFloat(text.style.right),
    );
    expect(container.querySelector('.rack-panel-bays-more')?.textContent).toMatch(/^\+\d+$/);
  });

  it('lets the PoE chip go before the address or the name when the line is full', () => {
    mounted(
      'switch',
      { rack_position: 0, ports: 24, poe_budget_w: 400 },
      { label: 'USW-Pro-48-PoE', ip: '192.168.100.250', vms: [] },
    );
    expect(screen.getByText('192.168.100.250')).toHaveClass('rack-panel-address');
    expect(screen.queryByText(/^PoE/)).toBeNull();
  });

  it('says what is plugged into each port in its tooltip', () => {
    const devices = [
      { id: 'dev', name: 'Core switch', type: 'switch', details: { ports: 8, port_config: { eth5: { untagged_vlan: 20 } } } },
      { id: 'pve2', name: 'pve2', type: 'server', details: { nic_count: 2 } },
      { id: 'pdu', name: 'Vertical PDU', type: 'pdu', details: {} },
    ] as unknown as Device[];
    const edges = [
      { id: 'a', source: 'dev', sourceHandle: 'eth5', target: 'pve2', targetHandle: 'nic-1', data: { speed: '10 GbE' } },
      { id: 'b', source: 'pdu', sourceHandle: 'pwr-out-2', target: 'dev', targetHandle: 'pwr-in-0', data: { connection_type: 'power' } },
    ] as Edge[];
    const info = portInfoOf(devices, edges).get('dev');
    expect(info?.labels).toEqual({
      eth5: 'eth5 → pve2 NIC 2 · 10 GbE · VLAN 20',
      'pwr-in-0': 'PSU 1 ← Vertical PDU socket 3',
    });
    const { container } = mounted('switch', { rack_position: 0, ports: 8 }, { portInfo: info, cabled: 'eth5,pwr-in-0' });
    expect(screen.getAllByTestId('handle').find(handle => handle.dataset.handleId === 'eth5')?.getAttribute('title')).toBe(
      'eth5 → pve2 NIC 2 · 10 GbE · VLAN 20',
    );
    expect(container.querySelector('.rack-panel-port.is-cabled')?.getAttribute('title')).toBe('eth5 → pve2 NIC 2 · 10 GbE · VLAN 20');
    expect(container.querySelector('.rack-panel-inlet.is-power')?.getAttribute('title')).toBe('PSU 1 ← Vertical PDU socket 3');
    // A port with nothing in it says its own name.
    expect(screen.getAllByTestId('handle').find(handle => handle.dataset.handleId === 'eth0')?.getAttribute('title')).toBe('eth0');
  });

  it('shows only its name, large, when the canvas is zoomed far out; its handles stay', () => {
    flow.zoom = 0.3;
    const { container } = mounted('switch', { rack_position: 0, ports: 24 }, { ip: '192.168.1.2' });
    const panel = container.querySelector('.rack-panel') as HTMLElement;
    expect(panel).toHaveClass('is-far');
    expect(parseFloat(panel.style.getPropertyValue('--panel-name-size'))).toBeGreaterThanOrEqual(19);
    expect(container.querySelector('.rack-panel-port')).toBeNull();
    expect(screen.queryByText('192.168.1.2')).toBeNull();
    expect(screen.getAllByTestId('handle').filter(handle => handle.dataset.position === 'bottom')).toHaveLength(24);
  });

  it('draws 48 ports in two staggered rows, each right above its handle', () => {
    const { container } = mounted('switch', { rack_position: 0, ports: 48 });
    const ports = [...container.querySelectorAll('.rack-panel-port')] as HTMLElement[];
    const rect = unitsRect({ width: 19 }, ['front'], { slot: 0, units: 1, face: 'front', half: null });
    const bottoms = panelHandles('switch', { ports: 48 }, mountOf('switch', { ports: 48 }), rect).filter(handle => handle.side === 'bottom');
    expect(ports).toHaveLength(48);
    expect(new Set(ports.map(port => port.style.bottom)).size).toBe(2);
    expect(ports[0].style.bottom).not.toBe(ports[1].style.bottom);
    ports.forEach((port, i) => {
      expect(parseFloat(port.style.left) + parseFloat(port.style.width) / 2).toBeCloseTo(bottoms[i].x, 5);
    });
  });

  it('shows more at the large detail: the model and the draw, the name on two lines when it is long', () => {
    const details = { rack_position: 0, rack_units: 2, model: 'Dell R730xd' };
    render(
      <DeviceFace
        type="server"
        label="Proxmox node in the basement number one"
        ip="192.168.1.20"
        details={details}
        watts={160}
        geometry={panelGeometry('server', details, 19)}
        status="ok"
        detail="large"
      />,
    );
    expect(screen.getByText('Dell R730xd')).toBeInTheDocument();
    expect(screen.getByText('160 W')).toBeInTheDocument();
    expect(screen.getByText('192.168.1.20')).toBeInTheDocument();
  });

  it('keeps a strip to its own attributes, outlined in its type colour, and a half-width tooltip with its address', () => {
    const { container, unmount } = mounted('pdu', { rack_position: 0, rack_mount: 'side', rack_side: 'left', rack_units: 12, outlets: 4 });
    const strip = container.querySelector('.rack-strip') as HTMLElement;
    expect(strip.hasAttribute('details')).toBe(false);
    expect(strip.hasAttribute('ip')).toBe(false);
    expect(strip.style.getPropertyValue('--node-accent')).not.toBe('');
    unmount();
    const half = mounted('minipc', { rack_position: 0, rack_half: 'left' }, { ip: '192.168.1.41' });
    expect((half.container.querySelector('.rack-panel') as HTMLElement).title).toBe('Core switch · 192.168.1.41');
  });

  it('knows what stands on a shelf, and draws it without ears, on the shelf\'s ledge', () => {
    const devices = [
      { id: 'rack', name: 'Rack', type: 'rack', details: { rack_size: 12, rack_items: [{ id: 's', kind: 'shelf', position: 4, units: 2 }] } },
      { id: 'modem', name: 'ISP modem', type: 'modem', parent_id: 'rack', details: { rack_position: 5, rack_half: 'left' } },
      { id: 'ap', name: 'U7 Pro', type: 'access_point', parent_id: 'rack', details: { rack_position: 4, rack_half: 'right' } },
      { id: 'sw', name: 'Switch', type: 'switch', parent_id: 'rack', details: { rack_position: 0 } },
      { id: 'rear', name: 'Rear box', type: 'minipc', parent_id: 'rack', details: { rack_position: 5, rack_face: 'rear' } },
    ] as unknown as Device[];
    const shelved = shelvedDevices(devices);
    expect(Object.fromEntries(shelved)).toEqual({ modem: 'ledge', ap: 'within' });

    const details = { rack_position: 5, rack_half: 'left' } as const;
    const { container } = render(
      <DeviceFace type="modem" label="ISP modem" details={details} geometry={panelGeometry('modem', details, 19)} status="ok" shelf="ledge" />,
    );
    expect(container.querySelector('.rack-panel-ear')).toBeNull();
    // Across the seam to the right half, flush on the outer side.
    const ledge = container.querySelector('.rack-panel-ledge') as HTMLElement;
    expect(ledge.style.right).toBe('-3px');
    expect(ledge.style.left).toBe('0px');
  });

  it('shrinks a far name to fit its panel instead of cutting it', () => {
    flow.zoom = 0.3;
    const { container } = mounted('nas', { rack_position: 0, rack_units: 4 }, { label: 'TrueNAS Supermicro 846 storage' });
    const panel = container.querySelector('.rack-panel') as HTMLElement;
    const text = container.querySelector('.rack-panel-text') as HTMLElement;
    const size = parseFloat(panel.style.getPropertyValue('--panel-name-size'));
    const room = parseFloat(panel.style.width) - parseFloat(text.style.left) - parseFloat(text.style.right);
    // On two lines of about half the name each, the larger way for a 4U panel; each line fits.
    expect(text).toHaveClass('is-two-lines');
    expect(size).toBeGreaterThanOrEqual(20);
    expect(('TrueNAS Supermicro 846 storage'.length / 2 + 2) * size * 0.56).toBeLessThanOrEqual(room);
  });

  it('keeps the two lines of a 1U panel seen large clear of its top edge and its ports', () => {
    const details = { rack_position: 0, ports: 8 };
    const { container } = render(
      <DeviceFace
        type="switch"
        label="USW-Aggregation"
        ip="192.168.1.11"
        details={details}
        watts={25}
        geometry={panelGeometry('switch', details, 19)}
        status="ok"
        detail="large"
      />,
    );
    const text = container.querySelector('.rack-panel-text') as HTMLElement;
    const port = container.querySelector('.rack-panel-port') as HTMLElement;
    const panel = container.querySelector('.rack-panel') as HTMLElement;
    const portTop = parseFloat(panel.style.height) - parseFloat(port.style.bottom) - parseFloat(port.style.height);
    expect(text).toHaveClass('is-compact');
    expect(parseFloat(text.style.top)).toBeGreaterThanOrEqual(2);
    expect(parseFloat(text.style.top) + parseFloat(text.style.height)).toBeLessThanOrEqual(portTop - 2);
    // Two lines: the name, then the address and the draw.
    const nameSize = parseFloat(panel.style.getPropertyValue('--panel-name-size'));
    const metaSize = parseFloat(panel.style.getPropertyValue('--panel-meta-size'));
    expect(nameSize * 1.1 + 1 + metaSize * 1.25).toBeLessThanOrEqual(parseFloat(text.style.height));
    expect(screen.getByText('192.168.1.11')).toBeInTheDocument();
  });
});
