import { useState } from 'react';
import { Check, Loader2, X } from 'lucide-react';
import { Button } from '../../../components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '../../../components/ui/dialog';
import { ReadOnlyCanvas } from '../../builder/components/read-only-canvas';
import { buildKindInfo } from '../../gaming/lib/kind';
import { plural } from '../../../lib/format';
import { cn } from '../../../lib/utils';
import {
  useAdminGallery,
  useAdminGalleryEntry,
  useModerateGalleryEntry,
  type GalleryCard,
  type GalleryStatus,
} from '../api/gallery';
import { GalleryThumbnail } from './gallery-thumbnail';

const STATUS_LABELS: Record<GalleryStatus | 'all', string> = {
  pending: 'Waiting for review',
  approved: 'Published',
  rejected: 'Not accepted',
  all: 'All',
};

const STATUS_OPTIONS = ['pending', 'approved', 'rejected', 'all'] as const satisfies ReadonlyArray<GalleryStatus | 'all'>;

/** An entry waiting for a decision needs a look; a published one is settled. */
const STATUS_TONE: Record<GalleryStatus, string> = {
  pending: 'text-status-warn',
  approved: 'text-status-ok',
  rejected: 'text-muted-foreground',
};

/** The submitted canvas of any entry, pending and rejected ones too. */
function EntryPreview({ id }: { id: string }) {
  const { data, isLoading, isError } = useAdminGalleryEntry(id);
  if (isLoading) return <p className="p-6 text-sm text-muted-foreground">Loading the canvas…</p>;
  if (isError || !data) return <p className="p-6 text-sm text-destructive" role="alert">The canvas could not be loaded.</p>;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <ReadOnlyCanvas build={data.build} />
    </div>
  );
}

export function GalleryModerationManager() {
  const [status, setStatus] = useState<(typeof STATUS_OPTIONS)[number]>('pending');
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [openEntry, setOpenEntry] = useState<GalleryCard | null>(null);
  const { data, isLoading } = useAdminGallery(status);
  const moderate = useModerateGalleryEntry();
  const entries = data?.data ?? [];

  const runModeration = (entry: GalleryCard, action: 'approve' | 'reject') => {
    moderate.mutate({ id: entry.id, action, note: notes[entry.id] || '' });
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">Gallery review</h2>
          <p className="text-sm text-muted-foreground">Review builds submitted to the gallery before they are shown.</p>
        </div>
        <select
          aria-label="Status"
          className="h-9 rounded-md border bg-background px-3 text-sm"
          value={status}
          onChange={event => setStatus(event.target.value as (typeof STATUS_OPTIONS)[number])}
        >
          {STATUS_OPTIONS.map(option => (
            <option key={option} value={option}>
              {STATUS_LABELS[option]}
            </option>
          ))}
        </select>
      </div>

      {isLoading ? (
        <p className="text-sm text-muted-foreground">Loading the queue…</p>
      ) : entries.length === 0 ? (
        <p className="app-empty-state text-sm text-muted-foreground">No build in this queue.</p>
      ) : (
        <div className="grid gap-4">
          {entries.map(entry => (
            <article key={entry.id} className="app-card p-4">
              <div className="flex flex-col gap-4 lg:flex-row lg:items-start">
                <GalleryThumbnail card={entry} className="aspect-[16/9] w-full shrink-0 rounded-md border bg-muted/40 p-2 sm:w-56" />
                <div className="min-w-0 flex-1 space-y-2">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                    <h3 className="min-w-0 truncate text-base font-semibold">{entry.title}</h3>
                    <span className={cn('text-sm', STATUS_TONE[entry.status])}>{STATUS_LABELS[entry.status]}</span>
                  </div>
                  {entry.description && <p className="text-sm text-muted-foreground">{entry.description}</p>}
                  <p className="text-xs text-muted-foreground">
                    {buildKindInfo(entry.kind).label}, {plural(entry.devices, 'device')},{' '}
                    {plural(entry.connections, 'connection')}, {plural(entry.guests, 'service')}
                  </p>
                  <button type="button" className="app-link text-xs" onClick={() => setOpenEntry(entry)}>
                    Open the canvas
                  </button>
                </div>
                <div className="w-full space-y-2 lg:w-72">
                  <textarea
                    className="h-20 w-full resize-none rounded-md border bg-background px-3 py-2 text-sm"
                    placeholder="Moderation note"
                    aria-label={`Moderation note for ${entry.title}`}
                    maxLength={500}
                    value={notes[entry.id] || ''}
                    onChange={event => setNotes(current => ({ ...current, [entry.id]: event.target.value }))}
                  />
                  <div className="grid grid-cols-2 gap-2">
                    <Button variant="outline" onClick={() => runModeration(entry, 'reject')} disabled={moderate.isPending}>
                      {moderate.isPending ? <Loader2 className="size-4 animate-spin" /> : <X className="size-4" />}
                      Reject
                    </Button>
                    <Button onClick={() => runModeration(entry, 'approve')} disabled={moderate.isPending}>
                      {moderate.isPending ? <Loader2 className="size-4 animate-spin" /> : <Check className="size-4" />}
                      Approve
                    </Button>
                  </div>
                </div>
              </div>
            </article>
          ))}
        </div>
      )}

      <Dialog open={openEntry !== null} onOpenChange={open => !open && setOpenEntry(null)}>
        <DialogContent className="flex h-[85vh] max-w-[calc(100vw-2rem)] flex-col gap-0 p-0 lg:max-w-[90vw]">
          <DialogHeader className="border-b p-4">
            <DialogTitle>{openEntry?.title}</DialogTitle>
            <DialogDescription>The canvas as submitted, read-only.</DialogDescription>
          </DialogHeader>
          {openEntry && <EntryPreview id={openEntry.id} />}
        </DialogContent>
      </Dialog>
    </div>
  );
}
