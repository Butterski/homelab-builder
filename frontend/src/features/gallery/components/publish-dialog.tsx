import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { Button } from '../../../components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../../../components/ui/dialog';
import { Input } from '../../../components/ui/input';
import { Label } from '../../../components/ui/label';
import { Textarea } from '../../../components/ui/textarea';
import { ApiError } from '../../../lib/api';
import { cn } from '../../../lib/utils';
import {
  useBuildGalleryEntry,
  useSubmitToGallery,
  useWithdrawFromGallery,
  type GalleryEntry,
} from '../api/gallery';

const STATUS: Record<GalleryEntry['status'], { word: string; dot: string }> = {
  approved: { word: 'Published', dot: 'bg-status-ok' },
  pending: { word: 'Waiting for review', dot: 'bg-status-warn' },
  rejected: { word: 'Not accepted', dot: 'bg-destructive' },
};

/** Where the entry stands: a status word, and what it means for the owner. */
function EntryStatus({ entry, onClose }: { entry: GalleryEntry; onClose: () => void }) {
  const { word, dot } = STATUS[entry.status];
  return (
    <div role="status" className="space-y-1 border-y py-3 text-sm">
      <p className="flex items-center gap-2 font-medium">
        <span aria-hidden="true" className={cn('size-2 shrink-0 rounded-full', dot)} />
        {word}
      </p>
      {entry.status === 'rejected' && entry.moderation_note && (
        <p>
          <span className="text-muted-foreground">The reviewer wrote: </span>
          {entry.moderation_note}
        </p>
      )}
      <p className="text-muted-foreground">
        {entry.status === 'approved' && (
          <>
            Anyone can see it and copy it into their projects.{' '}
            <Link to={`/gallery/${entry.id}`} className="app-link text-foreground" onClick={onClose}>
              Open it in the gallery
            </Link>
          </>
        )}
        {entry.status === 'pending' && 'It appears in the gallery once an admin approves it.'}
        {entry.status === 'rejected' && 'Change the build or the text and submit it again.'}
      </p>
    </div>
  );
}

function errorText(error: unknown, fallback: string): string {
  return error instanceof ApiError && error.message ? error.message : fallback;
}

/** Puts the open project in the gallery, where it appears once an admin approved it. */
export function PublishDialog({
  buildId,
  projectName,
  onClose,
}: {
  buildId: string;
  projectName: string;
  onClose: () => void;
}) {
  const { data: entry, isPending } = useBuildGalleryEntry(buildId);
  if (isPending) return null;
  return <PublishForm key={entry?.id ?? 'new'} buildId={buildId} entry={entry ?? null} projectName={projectName} onClose={onClose} />;
}

function PublishForm({
  buildId,
  entry,
  projectName,
  onClose,
}: {
  buildId: string;
  entry: GalleryEntry | null;
  projectName: string;
  onClose: () => void;
}) {
  const [title, setTitle] = useState(entry?.title ?? projectName);
  const [description, setDescription] = useState(entry?.description ?? '');
  const [error, setError] = useState<string | null>(null);
  const submit = useSubmitToGallery();
  const withdraw = useWithdrawFromGallery();
  const busy = submit.isPending || withdraw.isPending;

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    submit.mutate(
      { buildId, title: title.trim(), description: description.trim() },
      {
        onSuccess: () => {
          toast.success('Sent for review');
          onClose();
        },
        onError: err => setError(errorText(err, 'The build could not be submitted')),
      },
    );
  };

  const onWithdraw = () => {
    setError(null);
    withdraw.mutate(buildId, {
      onSuccess: () => {
        toast.success('Removed from the gallery');
        onClose();
      },
      onError: err => setError(errorText(err, 'The build could not be withdrawn')),
    });
  };

  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent className="w-[calc(100vw-2rem)] sm:max-w-lg">
        <form onSubmit={onSubmit}>
          <DialogHeader className="pr-6 text-left">
            <DialogTitle>Publish to gallery</DialogTitle>
            <DialogDescription>
              The gallery shows a copy of the canvas without your inventory, MAC addresses and notes. It
              appears once it is reviewed.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 py-4">
            {entry && <EntryStatus entry={entry} onClose={onClose} />}
            <div className="grid gap-1.5">
              <Label htmlFor="gallery-title">Title</Label>
              <Input
                id="gallery-title"
                value={title}
                maxLength={80}
                onChange={event => setTitle(event.target.value)}
                required
                minLength={3}
              />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="gallery-description">Description</Label>
              <Textarea
                id="gallery-description"
                value={description}
                maxLength={600}
                rows={4}
                onChange={event => setDescription(event.target.value)}
              />
            </div>
            {error && (
              <p className="text-sm text-destructive" role="alert">
                {error}
              </p>
            )}
          </div>
          <DialogFooter className="gap-2 sm:space-x-0">
            {entry && (
              <Button type="button" variant="outline" onClick={onWithdraw} disabled={busy}>
                Withdraw from gallery
              </Button>
            )}
            <Button type="submit" disabled={busy || title.trim().length < 3}>
              {entry ? 'Submit again for review' : 'Submit for review'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
