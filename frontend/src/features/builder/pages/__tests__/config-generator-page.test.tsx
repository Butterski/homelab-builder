import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import ConfigGeneratorPage from '../config-generator-page';
import { buildApi, type Build, type ConfigBundle } from '../../api/builds';
import { useBuilderStore } from '../../store/builder-store';
import { ApiError } from '../../../../lib/api';

vi.mock('../../api/builds', () => ({
  buildApi: {
    list: vi.fn(),
    get: vi.fn(),
    updateTopology: vi.fn(),
    validateNetwork: vi.fn().mockResolvedValue({ valid: true, errors: [], warnings: [] }),
    generateConfig: vi.fn(),
    downloadExportBundle: vi.fn(),
  },
}));

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));

const build: Build = {
  id: 'build-1',
  user_id: '1',
  name: 'Lab',
  revision: 3,
  created_at: '',
  updated_at: '',
  nodes: [{ id: 'router-1', type: 'router', name: 'Router', ip: '192.168.1.1', x: 0, y: 0, details: {} }],
  edges: [],
} as Build;

const bundle: ConfigBundle = {
  docker_compose: 'services: {}',
  env: '',
  ansible_inventory: '',
  nginx: '',
  network: [
    {
      target: 'mikrotik',
      title: 'MikroTik RouterOS',
      path: 'network/mikrotik.rsc',
      content: '/ip dns static\nadd name=nas.home.arpa address=192.168.1.100 comment="hlbuilder"\n',
    },
  ],
};

async function openPage() {
  render(
    <MemoryRouter>
      <ConfigGeneratorPage />
    </MemoryRouter>,
  );
  await screen.findByRole('tab', { name: 'MikroTik RouterOS' });
}

describe('ConfigGeneratorPage network files', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useBuilderStore.getState().clearCurrentBuild();
    useBuilderStore.setState({ currentBuildId: 'build-1' });
    vi.mocked(buildApi.list).mockResolvedValue([build]);
    vi.mocked(buildApi.get).mockResolvedValue(build);
    vi.mocked(buildApi.generateConfig).mockResolvedValue(bundle);
  });

  it('shows each network file from the server as a tab of its own', async () => {
    await openPage();
    fireEvent.click(screen.getByRole('tab', { name: 'MikroTik RouterOS' }));
    expect(screen.getByText('mikrotik.rsc', { selector: 'span' })).toBeInTheDocument();
    expect(screen.getByText(/add name=nas\.home\.arpa address=192\.168\.1\.100/)).toBeInTheDocument();
  });

  it('saves a new local domain with the build and generates the files again', async () => {
    vi.mocked(buildApi.updateTopology).mockResolvedValue({ build: { ...build, revision: 4, settings: { local_domain: 'lab.example' } } });
    await openPage();
    const input = screen.getByLabelText('Local domain');
    expect(input).toHaveValue('home.arpa');

    fireEvent.change(input, { target: { value: 'Lab.Example' } });
    fireEvent.blur(input);

    await waitFor(() => expect(buildApi.updateTopology).toHaveBeenCalledTimes(1));
    const sent = vi.mocked(buildApi.updateTopology).mock.calls[0][1];
    expect(sent.settings?.local_domain).toBe('lab.example');
    await waitFor(() => expect(buildApi.generateConfig).toHaveBeenCalledTimes(2));
  });

  it('keeps the domain the build had when the server refuses a new one', async () => {
    vi.mocked(buildApi.updateTopology).mockRejectedValue(
      new ApiError(422, '', 'invalid topology: settings.local_domain is not a valid domain'),
    );
    await openPage();
    const input = screen.getByLabelText('Local domain');
    fireEvent.change(input, { target: { value: 'bad-' } });
    fireEvent.blur(input);

    expect(await screen.findByRole('alert')).toHaveTextContent('settings.local_domain is not a valid domain');
    expect(input).toHaveValue('home.arpa');
    expect(useBuilderStore.getState().buildSettings.local_domain).toBeUndefined();
  });
});
