import { act, render, screen } from '@testing-library/react';
import { ReactFlow, ReactFlowProvider, type Edge, type Node } from '@xyflow/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useBuilderStore } from '../store/builder-store';
import { HardwareNode } from './hardware-node';

// jsdom has none, and React Flow measures with it.
vi.stubGlobal(
  'ResizeObserver',
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
);

const nodeTypes = { hardware: HardwareNode };

const SIZE = { width: 232, height: 120 };
const node = (id: string, data: Record<string, unknown>, extra: Partial<Node> = {}): Node => ({
  id,
  type: 'hardware',
  position: { x: 0, y: 0 },
  measured: SIZE,
  ...SIZE,
  data: { label: id, vms: [], internal_components: [], details: {}, ...data },
  ...extra,
});

const canvas = (nodes: Node[], edges: Edge[] = []) =>
  render(
    <ReactFlowProvider>
      <div style={{ width: 800, height: 600 }}>
        <ReactFlow nodes={nodes} edges={edges} nodeTypes={nodeTypes} />
      </div>
    </ReactFlowProvider>,
  );

const port = (container: HTMLElement, id: string, handle: string) =>
  container.querySelector<HTMLElement>(`[data-nodeid="${id}"][data-handleid="${handle}"]`)!;

describe('a device on the canvas', () => {
  beforeEach(() => {
    useBuilderStore.setState({ validationIssues: [], proposalPreview: null, tags: [{ id: 't', name: 'Critical', color: '#f00' }] as never });
    useBuilderStore.getState().setEdgePreferences({ cards: 'panel', hiddenCardRows: [] });
  });

  it('is its front panel: name, address and ports, the cabled ones lit', () => {
    const switchNode = node('Core', { type: 'switch', ip: '192.168.1.10', details: { ports: 8, model: 'CRS309', tags: ['t'] } });
    const { container } = canvas([switchNode, node('NAS', { type: 'nas' })], [
      { id: 'e', source: 'Core', sourceHandle: 'eth2', target: 'NAS', targetHandle: 'target-0' },
    ]);
    expect(screen.getByText('192.168.1.10')).toBeInTheDocument();
    expect(screen.getByText('CRS309')).toBeInTheDocument();
    expect(screen.getByText('Critical')).toBeInTheDocument();
    expect(port(container, 'Core', 'eth2')).toHaveClass('is-cabled');
    expect(port(container, 'Core', 'eth3')).not.toHaveClass('is-cabled');
    expect(port(container, 'NAS', 'target-0')).toHaveClass('is-cabled');
    // A port is called what the port settings and the setup guide call it.
    expect(port(container, 'Core', 'eth2')).toHaveAttribute('title', 'eth2');
    expect(port(container, 'Core', 'eth2')).toHaveTextContent('2');
  });

  it('leaves out what the View menu hides, and is a classic card when Settings says so', () => {
    const host = node('Host', { type: 'server_v2', ip: '192.168.1.5', details: { cpu: 8, ram: 32, model: 'R730' } });
    canvas([host]);
    act(() => useBuilderStore.getState().setEdgePreferences({ hiddenCardRows: ['address', 'load'] }));
    expect(screen.queryByText('192.168.1.5')).not.toBeInTheDocument();
    expect(screen.queryByText(/8 cores/)).not.toBeInTheDocument();
    expect(screen.getByText('R730')).toBeInTheDocument();
    act(() => useBuilderStore.getState().setEdgePreferences({ cards: 'classic' }));
    expect(screen.getByText('IP:')).toBeInTheDocument();
  });

  it('marks what is wrong with it, and opens the virtual network of a host', () => {
    useBuilderStore.setState({ validationIssues: [{ node_id: 'Host', type: 'warning', message: 'Runs out of addresses' }] as never });
    const open = vi.fn();
    const { container } = canvas([node('Host', { type: 'server_v2', onOpenVirtualNetwork: open }), node('Desk', { type: 'pc' })]);
    expect(screen.getByLabelText('Runs out of addresses')).toBeInTheDocument();
    expect(container.querySelectorAll('.panel-card.is-warning')).toHaveLength(1);
    screen.getByRole('button', { name: 'Open virtual network for Host', hidden: true }).click();
    expect(open).toHaveBeenCalledOnce();
  });
});
