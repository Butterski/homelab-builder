import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { HardwareSpec, HardwareType } from '../../../types';
import { HardwareNode } from './hardware-node';
import { mountOf, panelHandles, stripRect, unitsRect } from '../lib/rack/geometry';

// A Handle reports where it is put and on which side, as React Flow reads it.
vi.mock('@xyflow/react', () => ({
  useStore: (selector: (state: unknown) => unknown) =>
    selector({ nodeLookup: new Map(), edges: [], transform: [0, 0, 1], width: 0, height: 0 }),
  Handle: ({ id, position, style, className }: { id?: string; position?: string; style?: React.CSSProperties; className?: string }) => (
    <div data-testid="handle" data-handle-id={id} data-position={position} className={className} style={style} />
  ),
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
    expect(panel.title).toBe('Core switch');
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
});
