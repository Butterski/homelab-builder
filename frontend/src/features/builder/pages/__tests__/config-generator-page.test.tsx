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
  deployment: [
    { host_id: 'nas', host: 'NAS', folder: 'nas', compose: 'name: nas\n', env: 'TZ=Etc/UTC\n', services: 2, warnings: [], skipped: ['My App: not in the service library, so its image and ports are unknown'], extra: [] },
    { host_id: 'pi', host: 'Pi', folder: 'pi', compose: 'name: pi\n', env: '', services: 1, warnings: null, skipped: null, extra: null },
  ],
  ansible_inventory: '',
  ansible_playbook: '',
  nginx: '',
  traefik: '# Labels for containers on the host that runs Traefik',
  network: [
    {
      target: 'mikrotik',
      title: 'MikroTik RouterOS',
      path: 'network/mikrotik.rsc',
      content: '/ip dns static\nadd name=nas.home.arpa address=192.168.1.100 comment="hlbuilder"\n',
    },
  ],
  monitoring: [
    { path: 'monitoring/prometheus.yml', title: 'Prometheus', content: 'global:\n  scrape_interval: 30s\n' },
    { path: 'monitoring/gatus.yaml', title: 'Gatus', content: 'endpoints:\n  - name: NAS\n' },
  ],
};

async function openPage() {
  render(
    <MemoryRouter>
      <ConfigGeneratorPage />
    </MemoryRouter>,
  );
  await screen.findByRole('button', { name: 'MikroTik RouterOS' });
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

  it('shows each network file from the server as a file of its own', async () => {
    await openPage();
    fireEvent.click(screen.getByRole('button', { name: 'MikroTik RouterOS' }));
    expect(screen.getByText('network/mikrotik.rsc', { selector: 'span' })).toBeInTheDocument();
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

  it('shows the compose file of the host chosen in the Host select', async () => {
    await openPage();
    expect(screen.getByText(/name: nas/)).toHaveTextContent('# My App: not in the service library');
    fireEvent.change(screen.getByRole('combobox', { name: 'Host' }), { target: { value: 'pi' } });
    expect(screen.getByText(/name: pi/)).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'NAS (2 containers)' })).toBeInTheDocument();
  });

  it('shows a monitoring file of its own', async () => {
    await openPage();
    fireEvent.click(screen.getByRole('button', { name: 'Gatus' }));
    expect(screen.getByText(/- name: NAS/)).toBeInTheDocument();
    expect(screen.getAllByText('monitoring/gatus.yaml').length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: 'Homepage' })).not.toBeInTheDocument();
  });

  it('lists every backup file under its path', async () => {
    vi.mocked(buildApi.generateConfig).mockResolvedValue({
      ...bundle,
      backups: [
        { path: 'backup/nightly/nas/restic-nightly.timer', title: 'Timer', content: '[Timer]\nOnCalendar=*-*-* 03:00:00\n' },
        { path: 'backup/nightly/nas/restic-nightly.env.example', title: 'Env', content: 'RESTIC_PASSWORD_FILE=/etc/restic/nightly.password' },
      ],
    });
    await openPage();
    fireEvent.click(screen.getByRole('button', { name: 'Backup jobs' }));
    const block = screen.getByText(/==== backup\/nightly\/nas\/restic-nightly\.timer ====/);
    expect(block.textContent).toBe(
      '# ==== backup/nightly/nas/restic-nightly.timer ====\n[Timer]\nOnCalendar=*-*-* 03:00:00\n\n' +
        '# ==== backup/nightly/nas/restic-nightly.env.example ====\nRESTIC_PASSWORD_FILE=/etc/restic/nightly.password\n',
    );
  });

  it('says no backup job is planned when the bundle has no backup files', async () => {
    await openPage();
    fireEvent.click(screen.getByRole('button', { name: 'Backup jobs' }));
    expect(
      screen.getByText('# No backup job is planned yet: add one under Backups in the project menu.'),
    ).toBeInTheDocument();
  });

  it('counts every guest that runs on the hardware, LXC containers included', async () => {
    const host = {
      id: 'pve',
      type: 'server',
      name: 'pve',
      ip: '192.168.1.10',
      x: 0,
      y: 0,
      details: {},
      virtual_machines: [
        { id: 'g1', name: 'web01', type: 'vm' },
        { id: 'g2', name: 'dns01', type: 'lxc' },
        { id: 'g3', name: 'Jellyfin', type: 'container' },
        { id: 'g4', name: 'Valheim', type: 'container', details: { game: { profile: 'valheim' } } },
      ],
    };
    vi.mocked(buildApi.get).mockResolvedValue({ ...build, nodes: [...(build.nodes ?? []), host] } as Build);
    await openPage();
    expect(screen.getByText('Containers and VMs').nextElementSibling).toHaveTextContent('3');
  });

  it('switches the file from the select a narrow screen shows', async () => {
    await openPage();
    fireEvent.change(screen.getByRole('combobox', { name: 'File' }), { target: { value: 'net-mikrotik' } });
    expect(screen.getByText(/add name=nas\.home\.arpa/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'MikroTik RouterOS' })).toHaveAttribute('aria-current', 'true');
  });

  it('shows the Traefik labels of the bundle', async () => {
    await openPage();
    fireEvent.click(screen.getByRole('button', { name: 'Traefik labels' }));
    expect(screen.getByText(/Labels for containers on the host that runs Traefik/)).toBeInTheDocument();
  });

  it('saves a new time zone through setTimezone, then the save', async () => {
    vi.mocked(buildApi.updateTopology).mockResolvedValue({ build: { ...build, revision: 4, settings: { timezone: 'Europe/Berlin' } } });
    await openPage();
    const setTimezone = vi.spyOn(useBuilderStore.getState(), 'setTimezone');
    const input = screen.getByLabelText('Time zone');
    fireEvent.change(input, { target: { value: ' Europe/Berlin ' } });
    fireEvent.blur(input);

    await waitFor(() => expect(buildApi.updateTopology).toHaveBeenCalledTimes(1));
    expect(setTimezone).toHaveBeenCalledWith('Europe/Berlin');
    expect(setTimezone.mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(buildApi.updateTopology).mock.invocationCallOrder[0],
    );
    expect(vi.mocked(buildApi.updateTopology).mock.calls[0][1].settings?.timezone).toBe('Europe/Berlin');
  });

  it('puts back only the time zone when the server refuses it', async () => {
    vi.mocked(buildApi.updateTopology).mockImplementation(async () => {
      // Traffic rules saved from the canvas while this save was on its way.
      useBuilderStore.setState(state => ({ buildSettings: { ...state.buildSettings, traffic: { rules: [] } } }));
      throw new ApiError(422, '', 'invalid topology: settings.timezone is not a known time zone');
    });
    await openPage();
    const input = screen.getByLabelText('Time zone');
    fireEvent.change(input, { target: { value: 'Mars/Base' } });
    fireEvent.blur(input);

    expect(await screen.findByRole('alert')).toHaveTextContent('settings.timezone is not a known time zone');
    expect(useBuilderStore.getState().buildSettings).toEqual({ traffic: { rules: [] } });
    expect(input).toHaveValue('');
  });

  it('keeps the build the server sent after a conflict', async () => {
    const latest = { ...build, revision: 5, settings: { timezone: 'Asia/Tokyo', traffic: { rules: [] } } } as Build;
    vi.mocked(buildApi.updateTopology).mockRejectedValue(new ApiError(409, '', 'conflict', { build: latest }));
    await openPage();
    const input = screen.getByLabelText('Time zone');
    fireEvent.change(input, { target: { value: 'Europe/Berlin' } });
    fireEvent.blur(input);

    await screen.findByRole('alert');
    expect(useBuilderStore.getState().buildSettings).toEqual(latest.settings);
    expect(input).toHaveValue('Asia/Tokyo');
  });
});
