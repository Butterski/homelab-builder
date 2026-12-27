import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import type { ReactNode } from 'react';
import type * as ApiModule from '../../lib/api';

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  del: vi.fn(),
  patch: vi.fn(),
  user: { id: 'u1' } as { id: string } | null,
}));

vi.mock('../../lib/api', async importOriginal => ({
  ...(await importOriginal<typeof ApiModule>()),
  api: { get: mocks.get, post: mocks.post, del: mocks.del, patch: mocks.patch },
}));
vi.mock('../auth/hooks/use-auth', () => ({ useAuth: () => ({ user: mocks.user }) }));
vi.mock('../builder/components/read-only-canvas', () => ({
  ReadOnlyCanvas: ({ build }: { build: { name: string } }) => <div>Canvas of {build.name}</div>,
}));

import GalleryPage from './pages/gallery-page';
import GalleryEntryPage from './pages/gallery-entry-page';
import { PublishDialog } from './components/publish-dialog';
import { GalleryModerationManager } from './components/gallery-moderation-manager';

const ENTRY = {
  id: '11111111-1111-1111-1111-111111111111',
  title: 'Rack in the attic',
  description: 'Two servers and a NAS',
  kind: 'homelab',
  devices: 5,
  connections: 4,
  guests: 3,
  status: 'approved',
  moderation_note: '',
  forks: 2,
  created_at: '',
  updated_at: '',
};

function renderAt(path: string, children: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/gallery" element={children} />
          <Route path="/gallery/:id" element={children} />
          <Route path="/builder/:id" element={<p>Builder opened</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.user = { id: 'u1' };
});

describe('gallery page', () => {
  it('lists the approved builds the API returns', async () => {
    mocks.get.mockResolvedValue({
      entries: [
        {
          ...ENTRY,
          nodes: [
            { id: 'r', type: 'router', x: 0, y: 0 },
            { id: 's', type: 'switch', x: 0, y: 200 },
          ],
          edges: [{ source: 'r', target: 's', type: 'ethernet' }],
        },
      ],
      total: 1,
    });
    renderAt('/gallery', <GalleryPage />);

    const link = await screen.findByRole('link', { name: /Rack in the attic/ });
    expect(link).toHaveAttribute('href', `/gallery/${ENTRY.id}`);
    expect(screen.getByText('Homelab, 5 devices, 2 copies')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: /Rack in the attic/ })).toBeInTheDocument();
    expect(mocks.get).toHaveBeenCalledWith('/api/gallery?limit=24&offset=0');
    expect(screen.queryByRole('button', { name: 'Show more' })).not.toBeInTheDocument();
  });
});

describe('gallery entry page', () => {
  it('copies the build into the projects and opens it', async () => {
    mocks.get.mockResolvedValue({ entry: ENTRY, build: { id: 'snap', name: 'Rack in the attic', nodes: [] } });
    mocks.post.mockResolvedValue({ id: 'new-build' });
    renderAt(`/gallery/${ENTRY.id}`, <GalleryEntryPage />);

    await userEvent.click(await screen.findByRole('button', { name: 'Use this build' }));

    expect(mocks.post).toHaveBeenCalledWith(`/api/gallery/${ENTRY.id}/fork`, {});
    expect(await screen.findByText('Builder opened')).toBeInTheDocument();
  });

  it('asks a visitor to sign in first', async () => {
    mocks.user = null;
    mocks.get.mockResolvedValue({ entry: ENTRY, build: { id: 'snap', name: 'Rack in the attic', nodes: [] } });
    renderAt(`/gallery/${ENTRY.id}`, <GalleryEntryPage />);

    expect(await screen.findByRole('button', { name: 'Sign in to use this build' })).toBeInTheDocument();
  });
});

describe('publish dialog', () => {
  it('submits the title and the description', async () => {
    mocks.get.mockResolvedValue({ entry: null });
    mocks.post.mockResolvedValue({ ...ENTRY, status: 'pending' });
    const onClose = vi.fn();
    renderAt('/gallery', <PublishDialog buildId="b1" projectName="Basement Lab" onClose={onClose} />);

    const title = await screen.findByRole('textbox', { name: 'Title' });
    expect(title).toHaveValue('Basement Lab');
    await userEvent.clear(title);
    await userEvent.type(title, 'My first lab');
    await userEvent.type(screen.getByRole('textbox', { name: 'Description' }), 'A small one');
    await userEvent.click(screen.getByRole('button', { name: 'Submit for review' }));

    expect(mocks.post).toHaveBeenCalledWith('/api/builds/b1/gallery', {
      title: 'My first lab',
      description: 'A small one',
    });
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it('shows why an entry was not accepted', async () => {
    mocks.get.mockResolvedValue({ entry: { ...ENTRY, status: 'rejected', moderation_note: 'Empty canvas' } });
    renderAt('/gallery', <PublishDialog buildId="b1" projectName="Basement Lab" onClose={vi.fn()} />);

    const status = await screen.findByRole('status');
    expect(status).toHaveTextContent('Not accepted');
    expect(status).toHaveTextContent('The reviewer wrote: Empty canvas');
    expect(screen.getByRole('button', { name: 'Submit again for review' })).toBeInTheDocument();
  });
});

describe('gallery moderation', () => {
  it('opens a pending entry through the admin route', async () => {
    mocks.get.mockImplementation(async (url: string) =>
      url.startsWith('/api/admin/gallery?')
        ? { data: [{ ...ENTRY, status: 'pending', nodes: [], edges: [] }] }
        : { entry: { ...ENTRY, status: 'pending' }, build: { name: 'Rack in the attic' } },
    );
    renderAt('/gallery', <GalleryModerationManager />);

    const open = await screen.findByRole('button', { name: 'Open the canvas' });
    // The status is said in words, in the filter and on the entry.
    expect(screen.getByRole('combobox', { name: 'Status' })).toHaveDisplayValue('Waiting for review');
    expect(screen.getByText('Waiting for review', { selector: 'span' })).toBeInTheDocument();
    await userEvent.click(open);

    expect(await screen.findByText('Canvas of Rack in the attic')).toBeInTheDocument();
    expect(mocks.get).toHaveBeenCalledWith(`/api/admin/gallery/${ENTRY.id}`);
  });
});
