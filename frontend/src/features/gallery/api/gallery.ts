import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../../lib/api';
import type { BuildKind } from '../../../types';
import type { Build } from '../../builder/api/builds';
import type { RackFace, RackHalf, RackSide, RackStyle, RackWidth } from '../../builder/lib/rack/geometry';

export type GalleryStatus = 'pending' | 'approved' | 'rejected';

export interface GalleryEntry {
  id: string;
  build_id?: string;
  title: string;
  description: string;
  kind: BuildKind;
  devices: number;
  connections: number;
  guests: number;
  status: GalleryStatus;
  moderation_note: string;
  reviewed_at?: string;
  forks: number;
  created_at: string;
  updated_at: string;
}

export interface GalleryNode {
  id: string;
  type: string;
  x: number;
  y: number;
  parent_id?: string;
  /** A rack: its height in units, its width in inches, the faces it is drawn with, and whether it is a classic rack. */
  rack?: { size: number; width: RackWidth; faces: RackFace[]; style: RackStyle };
  /**
   * A device mounted in a rack; `slot` is null until it has a unit (in a
   * classic rack the card then stands in the row of its stored y).
   */
  mount?: { slot: number | null; units: number; face: RackFace; half: RackHalf | null; side: RackSide | null };
}

export interface GalleryEdge {
  source: string;
  target: string;
  type: string;
}

/** An approved entry as the gallery lists it, with enough of the graph for a miniature. */
export interface GalleryCard extends GalleryEntry {
  nodes: GalleryNode[];
  edges: GalleryEdge[];
}

export interface GalleryView {
  entry: GalleryEntry;
  build: Build;
}

export const GALLERY_PAGE_SIZE = 24;

export const galleryApi = {
  list: (kind: BuildKind | '', offset: number) => {
    const query = new URLSearchParams({ limit: String(GALLERY_PAGE_SIZE), offset: String(offset) });
    if (kind) query.set('kind', kind);
    return api.get<{ entries: GalleryCard[]; total: number }>(`/api/gallery?${query}`);
  },
  get: (id: string) => api.get<GalleryView>(`/api/gallery/${id}`),
  forBuild: (buildId: string) => api.get<{ entry: GalleryEntry | null }>(`/api/builds/${buildId}/gallery`),
  submit: (buildId: string, input: { title: string; description: string }) =>
    api.post<GalleryEntry>(`/api/builds/${buildId}/gallery`, input),
  withdraw: (buildId: string) => api.del<void>(`/api/builds/${buildId}/gallery`),
  fork: (id: string) => api.post<Build>(`/api/gallery/${id}/fork`, {}),
};

/** Approved entries of one kind ('' for all), page after page. */
export function useGalleryList(kind: BuildKind | '', pages = 1) {
  return useQuery({
    queryKey: ['gallery', kind, pages],
    queryFn: async () => {
      const first = await galleryApi.list(kind, 0);
      const entries = [...first.entries];
      for (let page = 1; page < pages && entries.length < first.total; page += 1) {
        const next = await galleryApi.list(kind, page * GALLERY_PAGE_SIZE);
        if (next.entries.length === 0) break;
        entries.push(...next.entries);
      }
      return { entries, total: first.total };
    },
    placeholderData: previous => previous,
    staleTime: 60_000,
  });
}

export function useGalleryEntry(id: string | undefined) {
  return useQuery({
    queryKey: ['gallery-entry', id],
    queryFn: () => galleryApi.get(id!),
    enabled: !!id,
    retry: false,
  });
}

export function useBuildGalleryEntry(buildId: string | null | undefined) {
  return useQuery({
    queryKey: ['build-gallery', buildId],
    queryFn: async () => (await galleryApi.forBuild(buildId!)).entry,
    enabled: !!buildId,
  });
}

export function useSubmitToGallery() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ buildId, title, description }: { buildId: string; title: string; description: string }) =>
      galleryApi.submit(buildId, { title, description }),
    onSuccess: (entry, { buildId }) => queryClient.setQueryData(['build-gallery', buildId], entry),
  });
}

export function useWithdrawFromGallery() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (buildId: string) => galleryApi.withdraw(buildId),
    onSuccess: (_, buildId) => {
      queryClient.setQueryData(['build-gallery', buildId], null);
      queryClient.invalidateQueries({ queryKey: ['gallery'] });
    },
  });
}

export function useForkGalleryEntry() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => galleryApi.fork(id),
    onSuccess: (_, id) => {
      queryClient.invalidateQueries({ queryKey: ['builds'] });
      queryClient.invalidateQueries({ queryKey: ['gallery-entry', id] });
    },
  });
}

export function useAdminGallery(status: GalleryStatus | 'all') {
  return useQuery<{ data: GalleryCard[] }>({
    queryKey: ['admin-gallery', status],
    queryFn: () => api.get<{ data: GalleryCard[] }>(`/api/admin/gallery?status=${status}`),
    staleTime: 20_000,
  });
}

/** Any entry, whatever its status, for a moderator (GET /api/admin/gallery/:id). */
export function useAdminGalleryEntry(id: string | null) {
  return useQuery({
    queryKey: ['admin-gallery-entry', id],
    queryFn: () => api.get<GalleryView>(`/api/admin/gallery/${id}`),
    enabled: !!id,
    retry: false,
  });
}

export function useModerateGalleryEntry() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, action, note }: { id: string; action: 'approve' | 'reject'; note: string }) =>
      api.patch<{ data: GalleryEntry }>(`/api/admin/gallery/${id}/moderate`, { action, note }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admin-gallery'] });
      queryClient.invalidateQueries({ queryKey: ['gallery'] });
    },
  });
}
