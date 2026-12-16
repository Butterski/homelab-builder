import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { TrafficReport, TrafficRule } from '../api/traffic';

const apiGet = vi.hoisted(() => vi.fn());

vi.mock('@/lib/api', () => ({
  api: { get: apiGet },
  ApiError: class ApiError extends Error {},
  authHeaders: () => ({}),
}));
vi.mock('@/features/builder/api/builds', () => ({ buildApi: {} }));
vi.mock('@/features/builder/api/proposals', () => ({ proposalApi: {} }));

import { useBuilderStore, type ProposalPreviewState } from '@/features/builder/store/builder-store';
import { upsertRule } from '../lib/traffic-writes';
import { useTrafficPanel } from '../store/traffic-panel';
import { TrafficPanel } from './traffic-panel';

const lanId = '11111111-1111-4111-8111-111111111111';
const serversId = '22222222-2222-4222-8222-222222222222:eth1';

const report: TrafficReport = {
  revision: 3,
  zones: [
    { id: 'internet', name: 'Internet', kind: 'internet', role: 'wan', subnet: '', members: 0, services: [] },
    { id: lanId, name: 'LAN', kind: 'router', role: 'lan', subnet: '192.168.1.0/24', members: 4, services: [] },
    {
      id: serversId,
      name: 'Servers',
      kind: 'port',
      role: 'lan',
      subnet: '192.168.20.0/24',
      members: 2,
      services: [{ guest_id: 'g1', host_id: 'h1', name: 'Pi-hole', ports: ['udp/53', 'tcp/80'] }],
    },
  ],
  rules: [],
  cells: [],
  issues: [
    {
      code: 'dns_unreachable',
      level: 'warning',
      message: 'Devices in LAN cannot reach the DNS server Pi-hole in Servers.',
    },
  ],
  enabled: false,
};

const storedRules = () => useBuilderStore.getState().buildSettings.traffic?.rules;

// The panel runs on the real builder store: what it writes is what the
// autosave would save. Only the request is replaced.
describe('TrafficPanel on the builder store', () => {
  beforeEach(() => {
    apiGet.mockReset();
    apiGet.mockResolvedValue(report);
    useBuilderStore.getState().clearCurrentBuild();
    useBuilderStore.setState({ currentBuildId: 'b1', currentRevision: 3, buildStatus: 'ready' });
    useTrafficPanel.setState({ open: true });
    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <TrafficPanel />
      </QueryClientProvider>,
    );
  });

  it('shows the default policy and the issues of the open build', async () => {
    expect(
      await screen.findByRole('button', { name: 'From LAN to Servers: Blocked' }),
    ).toBeInTheDocument();
    expect(apiGet).toHaveBeenCalledWith('/api/builds/b1/traffic');
    expect(screen.getByRole('button', { name: 'From LAN to Internet: Allowed' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'From Internet to LAN: Blocked' })).toBeInTheDocument();
    expect(
      screen.getByText('Devices in LAN cannot reach the DNS server Pi-hole in Servers.'),
    ).toBeInTheDocument();
  });

  it('allows ports from one network to another', async () => {
    fireEvent.click(await screen.findByRole('button', { name: 'From LAN to Servers: Blocked' }));
    fireEvent.change(screen.getByLabelText('Ports'), { target: { value: 'TCP/443' } });
    fireEvent.click(screen.getByRole('button', { name: 'Allow' }));
    expect(storedRules()).toEqual([
      { from: lanId, to: serversId, action: 'allow', ports: ['tcp/443'] },
    ]);
    // The matrix follows the store before the server has seen the rule.
    expect(
      await screen.findByRole('button', { name: 'From LAN to Servers: tcp/443' }),
    ).toBeInTheDocument();
  });

  it('refuses ports it cannot read and writes nothing', async () => {
    fireEvent.click(await screen.findByRole('button', { name: 'From LAN to Servers: Blocked' }));
    fireEvent.change(screen.getByLabelText('Ports'), { target: { value: 'tcp/9-3' } });
    fireEvent.click(screen.getByRole('button', { name: 'Allow' }));
    expect(screen.getByText('"tcp/9-3": a range starts at the lower port')).toBeInTheDocument();
    expect(storedRules()).toBeUndefined();
  });

  it('replaces the rule of the pair and removes it again', async () => {
    const existing: TrafficRule = { from: lanId, to: serversId, action: 'allow', ports: ['udp/53'] };
    act(() => useBuilderStore.getState().setTrafficRules([existing]));
    fireEvent.click(await screen.findByRole('button', { name: 'From LAN to Servers: udp/53' }));
    expect(screen.getByLabelText('Ports')).toHaveValue('udp/53');
    fireEvent.change(screen.getByLabelText('Ports'), { target: { value: 'udp/53, tcp/80' } });
    fireEvent.click(screen.getByRole('button', { name: 'Allow' }));
    expect(storedRules()).toEqual([{ ...existing, ports: ['udp/53', 'tcp/80'] }]);

    fireEvent.click(screen.getByRole('button', { name: 'From LAN to Servers: udp/53, tcp/80' }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove rule' }));
    expect(storedRules()).toEqual([]);
  });

  it('blocks a network from the Internet and unblocks it', async () => {
    fireEvent.click(await screen.findByRole('button', { name: 'From LAN to Internet: Allowed' }));
    const tick = screen.getByLabelText('Block LAN from the Internet');
    fireEvent.click(tick);
    expect(storedRules()).toEqual([{ from: lanId, to: 'internet', action: 'block', ports: ['any'] }]);
    expect(
      await screen.findByRole('button', { name: 'From LAN to Internet: Blocked' }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText('Block LAN from the Internet'));
    expect(storedRules()).toEqual([]);
  });

  it('changes nothing while a proposal is reviewed', async () => {
    await screen.findByRole('button', { name: 'From LAN to Servers: Blocked' });
    act(() => useBuilderStore.setState({ proposalPreview: {} as ProposalPreviewState }));
    expect(screen.getByRole('button', { name: 'From LAN to Servers: Blocked' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'From LAN to Internet: Allowed' })).toBeDisabled();
    expect(
      upsertRule({ from: lanId, to: serversId, action: 'allow', ports: ['tcp/443'] }),
    ).toBe(false);
    expect(storedRules()).toBeUndefined();
    expect(screen.getByText(/Close it to change the\s+traffic rules\./)).toBeInTheDocument();
  });
});
