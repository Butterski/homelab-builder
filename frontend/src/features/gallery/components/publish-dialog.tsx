import { useState, type FormEvent } from 'react';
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
import {
  useBuildGalleryEntry,
  useSubmitToGallery,
  useWithdrawFromGallery,
  type GalleryEntry,
} from '../api/gallery';

function statusLine(entry: GalleryEntry): string {
  if (entry.status === 'approved') return 'Published';
  if (entry.status === 'rejected') {
    return entry.moderation_note ? `Not accepted: ${entry.moderation_note}` : 'Not accepted';
  }
  return 'Waiting for review';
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
      <DialogContent className="sm:max-w-lg">
        <form onSubmit={onSubmit}>
          <DialogHeader>
            <DialogTitle>Publish to gallery</DialogTitle>
            <DialogDescription>
              The gallery shows a copy of the canvas without your inventory, MAC addresses and notes. It
              appears once it is reviewed.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 py-4">
            {entry && (
              <p className="text-sm" role="status">
                {statusLine(entry)}
              </p>
            )}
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
          <DialogFooter>
            {entry && (
              <Button type="button" variant="outline" onClick={onWithdraw} disabled={busy}>
                Withdraw
              </Button>
            )}
            <Button type="submit" disabled={busy || title.trim().length < 3}>
              {entry ? 'Submit again' : 'Submit'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
