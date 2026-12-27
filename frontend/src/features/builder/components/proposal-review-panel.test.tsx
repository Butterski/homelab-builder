import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type * as ProposalsModule from '../api/proposals';

const previewSubset = vi.hoisted(() => vi.fn());

vi.mock('../api/builds', () => ({ buildApi: {} }));
// The real dependency rules, with the server's answer made up.
vi.mock('../api/proposals', async importOriginal => ({
  ...(await importOriginal<typeof ProposalsModule>()),
  proposalApi: { previewSubset },
}));

import { ProposalReviewPanel } from './proposal-review-panel';
import { useBuilderStore, type ProposalPreviewState } from '../store/builder-store';
import type { Build } from '../api/builds';
import type { Proposal, ProposalOp } from '../api/proposals';

const counts = {
  nodes_added: 1, nodes_removed: 1, nodes_changed: 1, connections_added: 1, connections_removed: 0,
  connections_changed: 0, vms_added: 1, vms_removed: 0, vms_changed: 0, components_added: 1,
  components_removed: 0, ip_changes: 1, total: 6,
};

function proposal(overrides: Partial<Proposal> = {}): Proposal {
  return {
    id: 'proposal-1', build_id: 'build-1', summary: 'Add a NAS for backups', source: 'mcp',
    source_label: 'Claude Code', status: 'pending', status_reason: '', base_revision: 3,
    created_at: new Date(Date.now() - 120_000).toISOString(),
    diff: {
      counts,
      build_name: { field: 'name', before: 'Lab', after: 'Rack Lab' },
      nodes: {
        added: [{ id: 'nas', name: 'Backup NAS', type: 'nas', ip: '192.168.1.100' }],
        removed: [{ id: 'ap', name: 'Old AP', type: 'access_point' }],
        changed: [{ id: 'sw', name: 'Switch', type: 'switch', changes: [{ field: 'details.ports', before: 8, after: 16 }, { field: 'details.nat_enabled', before: null, after: true }] }],
      },
      connections: {
        added: [{ source: 'sw', target: 'nas', source_name: 'Switch', target_name: 'Backup NAS', source_handle: 'eth2', target_handle: 'target-0', type: 'ethernet', speed: '10 GbE' }],
        removed: [], changed: [],
      },
      vms: { added: [{ id: 'vm', name: 'Jellyfin', type: 'container', host_id: 'nas', host_name: 'Backup NAS', ip: '192.168.1.101' }], removed: [], changed: [] },
      components: { added: [{ id: 'disk', name: 'Exos 8TB', type: 'disk', host_id: 'nas', host_name: 'Backup NAS' }], removed: [] },
      ip_changes: [{ kind: 'node', id: 'sw', name: 'Switch', before: '192.168.1.10', after: '192.168.1.11' }],
    },
    ...overrides,
  };
}

function open(value: Proposal, issues: ProposalPreviewState['validationIssues'] = []) {
  useBuilderStore.setState({
    proposalPreview: {
      proposal: value, nodes: [], edges: [], hardwareNodes: [], validationIssues: issues,
      changedNodeIds: [], focus: null,
    },
  });
}

const handlers = { onApply: vi.fn(), onReject: vi.fn(), onClose: vi.fn() };

/** A NAS, its cable and a service on it: the cable and the service need the NAS. */
const opList: ProposalOp[] = [
  { index: 0, op: 'add_node', label: 'Add nas "Backup NAS"', node_ids: ['nas'], depends_on: [] },
  { index: 1, op: 'connect', label: 'Connect "Switch" and "Backup NAS"', node_ids: ['sw', 'nas'], depends_on: [0] },
  { index: 2, op: 'add_vm', label: 'Add "Jellyfin" on "Backup NAS"', node_ids: ['nas'], depends_on: [0] },
];

const emptyBuild = {
  id: 'build-1', user_id: 'user-1', name: 'Lab', revision: 3, settings: {},
  created_at: '', updated_at: '', nodes: [], edges: [],
} as Build;

beforeEach(() => {
  vi.clearAllMocks();
  useBuilderStore.setState({ proposalPreview: null });
});

describe('ProposalReviewPanel', () => {
  it('renders nothing without an open proposal', () => {
    const { container } = render(<ProposalReviewPanel busy={null} {...handlers} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('lists every kind of change in plain words', () => {
    open(proposal(), [{ node_id: 'nas', message: 'address inside the DHCP pool', type: 'warning' }]);
    render(<ProposalReviewPanel busy={null} {...handlers} />);

    expect(screen.getByText('Add a NAS for backups')).toBeInTheDocument();
    expect(screen.getByText(/Claude Code · MCP/)).toBeInTheDocument();
    expect(screen.getByText('address inside the DHCP pool')).toBeInTheDocument();

    const devices = screen.getByRole('heading', { name: /Devices/ }).closest('section')!;
    expect(within(devices).getByText('Backup NAS')).toBeInTheDocument();
    expect(within(devices).getByText('nas · 192.168.1.100')).toBeInTheDocument();
    expect(within(devices).getByText('Old AP')).toBeInTheDocument();
    // Field changes read as "ports: 8 → 16", without the internal "details." prefix.
    expect(within(devices).getByText('ports:')).toBeInTheDocument();
    expect(within(devices).getByText('16')).toBeInTheDocument();
    expect(within(devices).getByText('nat enabled:')).toBeInTheDocument();
    expect(within(devices).getByText('on')).toBeInTheDocument();

    expect(screen.getByText('Switch eth2 → Backup NAS')).toBeInTheDocument();
    expect(screen.getByText('ethernet · 10 GbE')).toBeInTheDocument();
    expect(screen.getByText('on Backup NAS · container · 192.168.1.101')).toBeInTheDocument();
    expect(screen.getByText('disk in Backup NAS')).toBeInTheDocument();
    expect(screen.getByText('Rename project')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /Addresses that change/ })).toBeInTheDocument();
  });

  it('shows changes to the game plan and to game servers in plain words', () => {
    const base = proposal();
    open(
      proposal({
        summary: 'Open the Valheim server to friends',
        diff: {
          ...base.diff,
          counts: { ...counts, plan_changed: 4, vms_changed: 1 },
          vms: {
            added: [],
            removed: [],
            changed: [
              {
                id: 'vm',
                name: 'Valheim',
                type: 'container',
                host_id: 'host',
                host_name: 'Game Host',
                changes: [
                  { field: 'players', before: 5, after: 10 },
                  { field: 'exposure', before: 'lan', after: 'port_forward' },
                  { field: 'port_offset', before: 0, after: 10 },
                ],
              },
            ],
          },
          plan: [
            { field: 'kind', before: 'homelab', after: 'game_server' },
            { field: 'uplink.public_host', before: '', after: 'play.example.org' },
            { field: 'uplink.cgnat', before: '', after: 'no' },
            {
              field: 'power.circuits',
              before: [],
              after: [
                { id: 'c1', label: 'Hall', breaker_amps: 16 },
                { id: 'c2', label: '', breaker_amps: 10 },
              ],
            },
          ],
        },
      }),
    );
    render(<ProposalReviewPanel busy={null} {...handlers} />);

    const plan = screen.getByRole('heading', { name: /Game plan/ }).closest('section')!;
    // Kinds and circuits read the way the Game plan dialog shows them.
    expect(within(plan).getByText('Planned as:')).toBeInTheDocument();
    expect(within(plan).getByText('Homelab')).toBeInTheDocument();
    expect(within(plan).getByText('Game server')).toBeInTheDocument();
    expect(within(plan).getByText('Address friends connect to:')).toBeInTheDocument();
    expect(within(plan).getByText('Carrier-grade NAT:')).toBeInTheDocument();
    expect(within(plan).getByText('Power circuits:')).toBeInTheDocument();
    expect(within(plan).getByText('Hall 16 A, c2 10 A')).toBeInTheDocument();

    // A change of players or exposure is listed even when memory stays the same.
    expect(screen.getByText('players:')).toBeInTheDocument();
    expect(screen.getByText('exposure:')).toBeInTheDocument();
    expect(screen.getByText('port_forward')).toBeInTheDocument();
    expect(screen.getByText('port offset:')).toBeInTheDocument();
  });

  it('has no game plan section for a proposal that leaves the plan alone', () => {
    open(proposal());
    render(<ProposalReviewPanel busy={null} {...handlers} />);
    expect(screen.queryByRole('heading', { name: /Game plan/ })).not.toBeInTheDocument();
  });

  it('focuses the preview on the row that is clicked', async () => {
    const user = userEvent.setup();
    open(proposal());
    render(<ProposalReviewPanel busy={null} {...handlers} />);

    await user.click(screen.getByText('Switch eth2 → Backup NAS'));
    expect(useBuilderStore.getState().proposalPreview?.focus?.ids).toEqual(['sw', 'nas']);
    await user.click(screen.getByText('Jellyfin'));
    expect(useBuilderStore.getState().proposalPreview?.focus?.ids).toEqual(['nas']);
  });

  it('applies on one click and rejects with an optional reason', async () => {
    const user = userEvent.setup();
    open(proposal());
    render(<ProposalReviewPanel busy={null} {...handlers} />);

    await user.click(screen.getByRole('button', { name: 'Apply changes' }));
    expect(handlers.onApply).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: 'Reject' }));
    expect(handlers.onReject).not.toHaveBeenCalled();
    await user.type(screen.getByLabelText(/what to do differently/i), 'use the mini PC');
    await user.click(screen.getByRole('button', { name: 'Reject proposal' }));
    expect(handlers.onReject).toHaveBeenCalledWith('use the mini PC');

    await user.click(screen.getByRole('button', { name: 'Close preview' }));
    expect(handlers.onClose).toHaveBeenCalledTimes(1);
  });

  it('disables the decision buttons while an action is running', () => {
    open(proposal());
    render(<ProposalReviewPanel busy="apply" {...handlers} />);
    expect(screen.getByRole('button', { name: 'Apply changes' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Reject' })).toBeDisabled();
  });

  it('leaves out what depends on an unticked change, and shows the build without them', async () => {
    const user = userEvent.setup();
    previewSubset.mockResolvedValue({ excluded: [0, 1, 2], diff: { ...proposal().diff, counts }, preview: { build: emptyBuild } });
    open(proposal({ source: 'chat', op_list: opList }));
    render(<ProposalReviewPanel busy={null} {...handlers} />);

    const list = screen.getByRole('region', { name: 'Changes the assistant made' });
    const [nas, cable, service] = within(list).getAllByRole('checkbox');
    expect([nas, cable, service].every(box => (box as HTMLInputElement).checked)).toBe(true);

    await user.click(nas);

    expect(cable).not.toBeChecked();
    expect(cable).toBeDisabled();
    expect(service).not.toBeChecked();
    expect(service).toBeDisabled();
    expect(within(list).getAllByText('needs “Add nas "Backup NAS"”')).toHaveLength(2);
    await waitFor(() => expect(previewSubset).toHaveBeenCalledWith('build-1', 'proposal-1', [0, 1, 2]));
    expect(previewSubset).toHaveBeenCalledTimes(1);
    expect(useBuilderStore.getState().proposalPreview?.excluded).toEqual([0, 1, 2]);

    // Ticking the NAS again brings everything back.
    await user.click(nas);
    expect(service).toBeChecked();
    expect(useBuilderStore.getState().proposalPreview?.excluded).toBeUndefined();
  });

  it('applies the changes that stay ticked', async () => {
    const user = userEvent.setup();
    previewSubset.mockResolvedValue({ excluded: [2], diff: { ...proposal().diff, counts }, preview: { build: emptyBuild } });
    open(proposal({ source: 'chat', op_list: opList }));
    render(<ProposalReviewPanel busy={null} {...handlers} />);

    const list = screen.getByRole('region', { name: 'Changes the assistant made' });
    await user.click(within(list).getAllByRole('checkbox')[2]);

    const apply = screen.getByRole('button', { name: 'Apply 2 of 3 changes' });
    await user.click(apply);
    expect(handlers.onApply).toHaveBeenCalledWith([2]);
    await waitFor(() => expect(previewSubset).toHaveBeenCalledWith('build-1', 'proposal-1', [2]));
  });

  it('asks the assistant to revise one change of its proposal', async () => {
    const user = userEvent.setup();
    const onRevise = vi.fn();
    open(proposal({ source: 'chat', op_list: opList }));
    render(<ProposalReviewPanel busy={null} {...handlers} onRevise={onRevise} />);

    await user.click(screen.getAllByRole('button', { name: 'Revise' })[2]);
    await user.type(screen.getByLabelText(/What to change about/), 'Use Plex instead{Enter}');
    expect(onRevise).toHaveBeenCalledWith('Add "Jellyfin" on "Backup NAS"', 'Use Plex instead');
  });

  it('shows a proposal that is still being written, with nothing to decide yet', () => {
    useBuilderStore.setState({
      proposalPreview: {
        proposal: proposal({ id: 'draft', source: 'chat', created_at: '', summary: '' }),
        nodes: [], edges: [], hardwareNodes: [], validationIssues: [], changedNodeIds: [], focus: null,
        draft: { operations: 2, error: 'port eth9 does not exist' },
      },
    });
    render(<ProposalReviewPanel busy={null} {...handlers} />);

    expect(screen.getByRole('status')).toHaveTextContent('The assistant is writing this proposal — 2 changes so far');
    expect(screen.getByText('port eth9 does not exist')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Apply/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Reject' })).not.toBeInTheDocument();
  });

  it('explains a proposal that can no longer be applied and offers no Apply', () => {
    open(proposal({ status: 'conflict', status_reason: 'operations[1] (connect): source does not exist' }));
    render(<ProposalReviewPanel busy={null} {...handlers} />);

    expect(screen.getByText('This proposal no longer fits the build.')).toBeInTheDocument();
    expect(screen.getByText(/operations\[1\]/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Apply changes' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Reject' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Close' })).toBeInTheDocument();
  });
});
