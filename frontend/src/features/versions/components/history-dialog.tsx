import { useEffect, useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { formatDistanceToNow } from 'date-fns';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { TickBox } from '@/components/ui/tick-box';
import { useBuilderStore } from '@/features/builder/store/builder-store';
import { cn, errorMessage } from '@/lib/utils';
import { useVersions } from '../api/use-versions';
import { CURRENT_VERSION, versionsApi, type VersionSummary } from '../api/versions';
import { RESTORE_TEXT, useRestoreVersion } from '../hooks/use-restore-version';
import { useHistoryPanel } from '../store/history-panel';

const NAME_MAX = 80;

const REASON_LABELS: Record<VersionSummary['reason'], string> = {
  editing: 'Checkpoint',
  before_apply: 'Before a proposal was applied',
  before_restore: 'Before a restore',
  '': 'Checkpoint',
};

/** What a version is called in the list, the same words the server uses in a comparison. */
function versionLabel(version: VersionSummary): string {
  return version.kind === 'named' ? version.name : REASON_LABELS[version.reason];
}

function counted(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** A name the server accepts: trimmed, 1 to 80 characters. */
function cleanName(name: string): string | null {
  const trimmed = name.trim();
  return trimmed.length > 0 && [...trimmed].length <= NAME_MAX ? trimmed : null;
}

/** Saves what is pending, so "now" on the server is what the canvas shows. */
async function savePending(): Promise<void> {
  const store = useBuilderStore.getState();
  if (store.hasUnsavedChanges()) await store.reassignAllIPs();
}

type Editing = { id: string; mode: 'keep' | 'rename'; name: string; error: string | null };
type Confirm = { kind: 'restore' | 'delete'; version: VersionSummary };

/** What the dialog holds; mounted only while it is open, so nothing here runs during a drag. */
function HistoryBody({ onClose }: { onClose: () => void }) {
  const queryClient = useQueryClient();
  const { data, isLoading, isError } = useVersions();
  const buildId = useBuilderStore(state => state.currentBuildId);
  const revision = useBuilderStore(state => state.currentRevision);
  const ready = useBuilderStore(state => state.buildStatus === 'ready');
  const reviewing = useBuilderStore(state => state.proposalPreview !== null);
  const { restoring, restore } = useRestoreVersion();

  const [name, setName] = useState('');
  const [saveError, setSaveError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  // Which request runs, if any; every button waits for it.
  const [busy, setBusy] = useState<string | null>(null);

  // A review never touches the live graph, and a build that is not loaded is not saved.
  const locked = reviewing || !ready || !buildId;
  const disabled = locked || busy !== null || restoring;
  const versions = data?.versions ?? [];

  const refresh = () => queryClient.invalidateQueries({ queryKey: ['build-versions', buildId] });

  const run = async <T,>(what: string, task: () => Promise<T>): Promise<T> => {
    setBusy(what);
    try {
      return await task();
    } finally {
      setBusy(null);
    }
  };

  const save = async (event: FormEvent) => {
    event.preventDefault();
    const clean = cleanName(name);
    if (!buildId || !clean) return;
    setSaveError(null);
    try {
      await run('save', async () => {
        await savePending();
        await versionsApi.create(buildId, clean);
      });
      setName('');
      toast.success(`Saved version “${clean}”`);
      void refresh();
    } catch (error) {
      setSaveError(errorMessage(error, 'The version could not be saved.'));
    }
  };

  const submitName = async (event: FormEvent) => {
    event.preventDefault();
    if (!buildId || !editing) return;
    const clean = cleanName(editing.name);
    if (!clean) {
      setEditing({ ...editing, error: `A name is 1 to ${NAME_MAX} characters.` });
      return;
    }
    try {
      await run(editing.id, () => versionsApi.rename(buildId, editing.id, clean));
      setEditing(null);
      void refresh();
    } catch (error) {
      setEditing({ ...editing, error: errorMessage(error, 'The name could not be saved.') });
    }
  };

  const remove = async (version: VersionSummary) => {
    if (!buildId) return;
    try {
      await run(version.id, () => versionsApi.remove(buildId, version.id));
      setSelected(ids => ids.filter(id => id !== version.id));
      toast.success(`Deleted “${versionLabel(version)}”`);
      void refresh();
    } catch (error) {
      toast.error(errorMessage(error, 'The version could not be deleted.'));
    }
  };

  const compare = async (from: string, to: string) => {
    if (!buildId) return;
    try {
      const comparison = await run('compare', async () => {
        await savePending();
        return versionsApi.compare(buildId, from, to);
      });
      useBuilderStore.getState().startVersionComparison(comparison);
      onClose();
    } catch (error) {
      toast.error(errorMessage(error, 'The versions could not be compared.'));
    }
  };

  const toggle = (id: string, on: boolean) =>
    setSelected(ids => (on ? [...ids, id] : ids.filter(other => other !== id)));

  return (
    <>
      <DialogHeader className="border-b px-6 py-4">
        <DialogTitle>Version history</DialogTitle>
        <DialogDescription>
          Checkpoints are taken while you edit. Save a version to keep the build as it is now,
          compare two versions on the canvas, or bring an earlier one back.
        </DialogDescription>
      </DialogHeader>

      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-6 py-5">
        {reviewing && (
          <p className="text-sm text-muted-foreground">
            A proposal or a comparison is open on the canvas. Close it to save, compare or restore
            versions.
          </p>
        )}
        {!ready && (
          <p className="text-sm text-muted-foreground">
            The build is not loaded yet. Its versions show once it is.
          </p>
        )}

        <form className="space-y-1.5" onSubmit={save}>
          <label htmlFor="version-name" className="text-sm font-medium">
            Save a version
          </label>
          <div className="flex gap-2">
            <Input
              id="version-name"
              value={name}
              onChange={event => setName(event.target.value)}
              maxLength={NAME_MAX}
              placeholder="e.g. Before the VLAN rework"
              disabled={locked}
            />
            <Button type="submit" disabled={disabled || cleanName(name) === null}>
              {busy === 'save' && <Loader2 className="animate-spin" />}
              Save version
            </Button>
          </div>
          {saveError && (
            <p className="text-xs text-destructive" role="alert">
              {saveError}
            </p>
          )}
        </form>

        <section aria-label="Versions" className="space-y-2">
          {ready && isLoading && !data && (
            <p className="text-sm text-muted-foreground">Loading the versions...</p>
          )}
          {ready && isError && !data && (
            <p className="text-sm text-destructive">The versions could not be loaded.</p>
          )}
          <ul className="divide-y border-y">
            <li className="flex items-start gap-3 py-2.5">
              <TickBox
                className="mt-0.5"
                checked={selected.includes(CURRENT_VERSION)}
                disabled={locked}
                onChange={event => toggle(CURRENT_VERSION, event.target.checked)}
                aria-label="Select now for comparing"
              />
              <div className="min-w-0 flex-1">
                <p className="text-sm">
                  Now · revision <span className="font-mono">{revision}</span>
                </p>
                <p className="text-xs text-muted-foreground">The build as the canvas shows it.</p>
              </div>
            </li>
            {versions.map(version => {
              const label = versionLabel(version);
              const named = version.kind === 'named';
              const edit = editing?.id === version.id ? editing : null;
              return (
                <li key={version.id} className="flex items-start gap-3 py-2.5">
                  <TickBox
                    className="mt-0.5"
                    checked={selected.includes(version.id)}
                    disabled={locked}
                    onChange={event => toggle(version.id, event.target.checked)}
                    aria-label={`Select “${label}” for comparing`}
                  />
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <p className={cn('truncate text-sm', !named && 'text-muted-foreground')}>
                      {label}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {formatDistanceToNow(new Date(version.created_at), { addSuffix: true })} ·{' '}
                      <span className="tabular-nums">
                        {counted(version.devices, 'device', 'devices')} ·{' '}
                        {counted(version.connections, 'connection', 'connections')} ·{' '}
                        {counted(version.guests, 'guest', 'guests')}
                      </span>
                    </p>
                    {edit && (
                      <form className="space-y-1 pt-1" onSubmit={submitName}>
                        <div className="flex items-center gap-1.5">
                          <Input
                            autoFocus
                            value={edit.name}
                            onChange={event =>
                              setEditing({ ...edit, name: event.target.value, error: null })
                            }
                            maxLength={NAME_MAX}
                            placeholder="Name of this version"
                            aria-label={`Name for “${label}”`}
                            className="h-8 text-sm"
                          />
                          <Button type="submit" size="sm" disabled={disabled}>
                            {busy === version.id && <Loader2 className="animate-spin" />}
                            {edit.mode === 'keep' ? 'Keep' : 'Rename'}
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            onClick={() => setEditing(null)}
                          >
                            Cancel
                          </Button>
                        </div>
                        {edit.error && (
                          <p className="text-xs text-destructive" role="alert">
                            {edit.error}
                          </p>
                        )}
                      </form>
                    )}
                  </div>
                  <div className="flex shrink-0 flex-wrap justify-end gap-1">
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={disabled}
                      onClick={() => void compare(version.id, CURRENT_VERSION)}
                      aria-label={`Compare “${label}” with now`}
                    >
                      Compare with now
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={disabled}
                      onClick={() => setConfirm({ kind: 'restore', version })}
                      aria-label={`Restore “${label}”`}
                    >
                      Restore
                    </Button>
                    {!edit && (
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={disabled}
                        onClick={() =>
                          setEditing({
                            id: version.id,
                            mode: named ? 'rename' : 'keep',
                            name: named ? version.name : '',
                            error: null,
                          })
                        }
                        aria-label={named ? `Rename “${label}”` : `Keep “${label}”`}
                      >
                        {named ? 'Rename' : 'Keep…'}
                      </Button>
                    )}
                    {named && (
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={disabled}
                        onClick={() => setConfirm({ kind: 'delete', version })}
                        aria-label={`Delete “${label}”`}
                      >
                        Delete
                      </Button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
          {ready && data && versions.length === 0 && (
            <p className="text-sm text-muted-foreground">
              No versions yet. A checkpoint is taken while you edit; save a version to keep one
              under a name.
            </p>
          )}
        </section>
      </div>

      <footer className="flex flex-wrap items-center justify-between gap-3 border-t px-6 py-3">
        <p className="text-xs text-muted-foreground">
          {data
            ? `The newest ${data.limits.checkpoints} checkpoints are kept; up to ${data.limits.named} named versions.`
            : 'Tick two versions to compare them.'}
        </p>
        <Button
          variant="outline"
          disabled={disabled || selected.length !== 2}
          onClick={() => void compare(selected[0], selected[1])}
        >
          {busy === 'compare' && <Loader2 className="animate-spin" />}
          Compare selected
        </Button>
      </footer>

      <ConfirmDialog
        open={confirm !== null}
        onOpenChange={open => {
          if (!open) setConfirm(null);
        }}
        title={
          confirm
            ? `${confirm.kind === 'restore' ? 'Restore' : 'Delete'} “${versionLabel(confirm.version)}”?`
            : ''
        }
        description={
          confirm?.kind === 'delete'
            ? 'The version is removed from the history. The canvas does not change.'
            : RESTORE_TEXT
        }
        confirmLabel={confirm?.kind === 'delete' ? 'Delete' : 'Restore'}
        variant={confirm?.kind === 'delete' ? 'destructive' : 'default'}
        onConfirm={() => {
          if (!confirm) return;
          const { version } = confirm;
          if (confirm.kind === 'delete') void remove(version);
          else void restore(version.id, versionLabel(version)).then(done => done && onClose());
        }}
      />
    </>
  );
}

/**
 * The version history of the open build: save a named version, see the
 * checkpoints, compare two versions on the canvas, restore one.
 */
export function HistoryDialog() {
  const open = useHistoryPanel(state => state.open);
  const setOpen = useHistoryPanel(state => state.setOpen);

  // Leaving the builder closes it, so it does not open again with another build.
  useEffect(() => () => setOpen(false), [setOpen]);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="flex max-h-[88vh] max-w-2xl flex-col gap-0 p-0">
        <HistoryBody onClose={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  );
}
