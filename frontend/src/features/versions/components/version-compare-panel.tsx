import { useState } from 'react';
import { formatDistanceToNow } from 'date-fns';
import { Loader2, RotateCcw, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { DiffGroups } from '@/features/builder/components/diff-groups';
import { useBuilderStore } from '@/features/builder/store/builder-store';
import { CURRENT_VERSION, type VersionRef } from '../api/versions';
import { RESTORE_TEXT, useRestoreVersion } from '../hooks/use-restore-version';

function when(ref: VersionRef): string {
  return ref.id === CURRENT_VERSION
    ? `revision ${ref.revision}, now`
    : `revision ${ref.revision}, ${formatDistanceToNow(new Date(ref.created_at), { addSuffix: true })}`;
}

/**
 * Side panel of a version comparison: everything that changed from the older
 * version to the newer one, and the way to bring either back.
 */
export function VersionComparePanel() {
  const preview = useBuilderStore(state => state.proposalPreview);
  const endProposalPreview = useBuilderStore(state => state.endProposalPreview);
  const { restoring, restore } = useRestoreVersion();
  const [confirm, setConfirm] = useState<VersionRef | null>(null);

  const comparison = preview?.comparison;
  if (!preview || !comparison) return null;
  const { from, to } = comparison;
  const restorable = to.id === CURRENT_VERSION ? [from] : [from, to];

  return (
    <div className="flex h-full min-h-0 flex-col" aria-label="Compare versions">
      <header className="flex items-start justify-between gap-2 border-b px-4 py-3">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold">Compare versions</h3>
          <p className="truncate text-xs text-muted-foreground">
            “{from.label}” → “{to.label}”
          </p>
        </div>
        <Button
          variant="ghost"
          size="icon"
          className="size-8 shrink-0"
          onClick={endProposalPreview}
          aria-label="Close the comparison"
          title="Close the comparison (Esc)"
        >
          <X />
        </Button>
      </header>

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-2 py-3">
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 px-2 text-xs">
          <dt className="text-muted-foreground">From</dt>
          <dd className="min-w-0 truncate">
            {from.label} <span className="text-muted-foreground">· {when(from)}</span>
          </dd>
          <dt className="text-muted-foreground">To</dt>
          <dd className="min-w-0 truncate">
            {to.label} <span className="text-muted-foreground">· {when(to)}</span>
          </dd>
        </dl>
        <DiffGroups diff={preview.proposal.diff} />
      </div>

      <footer className="space-y-2 border-t px-4 py-3">
        {restorable.map(ref => (
          <Button
            key={ref.id}
            variant="outline"
            className="w-full justify-start"
            disabled={restoring}
            onClick={() => setConfirm(ref)}
          >
            {restoring ? <Loader2 className="animate-spin" /> : <RotateCcw />}
            <span className="truncate">Restore “{ref.label}”</span>
          </Button>
        ))}
        <Button variant="ghost" className="w-full" onClick={endProposalPreview}>
          Close
        </Button>
        <p className="text-[11px] leading-snug text-muted-foreground">
          Restoring replaces the canvas with that version. Ctrl+Z brings back what you have now.
        </p>
      </footer>

      <ConfirmDialog
        open={confirm !== null}
        onOpenChange={open => {
          if (!open) setConfirm(null);
        }}
        title={confirm ? `Restore “${confirm.label}”?` : ''}
        description={RESTORE_TEXT}
        confirmLabel="Restore"
        variant="default"
        onConfirm={() => {
          if (confirm) void restore(confirm.id, confirm.label);
        }}
      />
    </div>
  );
}
