import { beforeEach, describe, expect, it, vi } from 'vitest';
import { configure, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

vi.mock('../api/builds', () => ({
  buildApi: {
    updateTopology: vi.fn(),
    list: vi.fn().mockResolvedValue([]),
  },
}));

import { ApiError } from '../../../lib/api';
import { buildApi, type Build } from '../api/builds';
import { useBuilderStore } from '../store/builder-store';
import { ProjectMenu } from './project-menu';

configure({ asyncUtilTimeout: 5000 });

const BUILD = 'build-1';

function savedBuild(name: string): Build {
  return { id: BUILD, user_id: 'u', name, revision: 2, created_at: '', updated_at: '', nodes: [] };
}

function renderMenu(props: Partial<Parameters<typeof ProjectMenu>[0]> = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(['builds'], [savedBuild('Basement Lab'), { ...savedBuild('Other'), id: 'b2' }]);
  const onOpenReadiness = vi.fn();
  render(
    <QueryClientProvider client={client}>
      <ProjectMenu
        showGamePlan={false}
        onSave={vi.fn()}
        onOpenReadiness={onOpenReadiness}
        onOpenGamePlan={vi.fn()}
        onExport={vi.fn()}
        onStartTour={vi.fn()}
        {...props}
      />
    </QueryClientProvider>,
  );
  return { client, onOpenReadiness };
}

async function rename(to: string) {
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: /Basement Lab/ }));
  await user.click(await screen.findByRole('menuitem', { name: 'Rename' }));
  const field = await screen.findByRole('textbox', { name: 'Project name' });
  await user.clear(field);
  await user.type(field, `${to}{Enter}`);
}

beforeEach(() => {
  vi.clearAllMocks();
  useBuilderStore.getState().clearCurrentBuild();
  useBuilderStore.setState({
    currentBuildId: BUILD,
    buildStatus: 'ready',
    currentRevision: 1,
    projectName: 'Basement Lab',
    hardwareNodes: [],
    nodes: [],
    edges: [],
    validationIssues: [],
  });
});

describe('ProjectMenu', () => {
  it('says how many problems the build has and opens the report from there', async () => {
    useBuilderStore.setState({
      validationIssues: [
        { node_id: 'a', type: 'warning', message: 'w' },
        { node_id: 'b', type: 'error', message: 'e1' },
        { node_id: 'c', type: 'error', message: 'e2' },
      ],
    });
    const { onOpenReadiness } = renderMenu();

    // Errors are named before warnings: they are what stops a build.
    await userEvent.setup().click(screen.getByRole('button', { name: /2 errors/ }));
    expect(onOpenReadiness).toHaveBeenCalledOnce();
  });

  it('shows no count for a build without problems', () => {
    renderMenu();
    expect(screen.queryByText(/error|warning/)).toBeNull();
  });

  it('renames through the one save path and tells the list of projects', async () => {
    vi.mocked(buildApi.updateTopology).mockResolvedValue({ build: savedBuild('Rack') });
    const { client } = renderMenu();

    await rename('Rack');

    await waitFor(() => expect(buildApi.updateTopology).toHaveBeenCalledOnce());
    expect(vi.mocked(buildApi.updateTopology).mock.calls[0][1]).toMatchObject({ name: 'Rack', revision: 1 });
    await waitFor(() =>
      expect(client.getQueryData<Build[]>(['builds'])!.map(build => build.name)).toEqual(['Rack', 'Other']),
    );
    expect(useBuilderStore.getState().projectName).toBe('Rack');
  });

  it('keeps the old name when the server refuses the save', async () => {
    vi.mocked(buildApi.updateTopology).mockRejectedValue(new ApiError(422, 'UNKNOWN', 'invalid topology'));
    const { client } = renderMenu();

    await rename('Rack');

    await waitFor(() => expect(useBuilderStore.getState().saveState).toBe('error'));
    expect(useBuilderStore.getState().projectName).toBe('Basement Lab');
    expect(client.getQueryData<Build[]>(['builds'])![0].name).toBe('Basement Lab');
  });
});
