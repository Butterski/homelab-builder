import { lazy, memo, Suspense, useMemo, useState, type FormEvent } from 'react';
import {
  ArchiveRestore,
  ChevronDown,
  ClipboardCheck,
  Gamepad2,
  History,
  ScanSearch,
  Image as ImageIcon,
  Map as MapIcon,
  PencilLine,
  Save,
  Send,
} from 'lucide-react';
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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '../../../components/ui/dropdown-menu';
import { Input } from '../../../components/ui/input';
import { plural } from '../../../lib/format';
import { cn } from '../../../lib/utils';
import { useHistoryPanel } from '../../versions/store/history-panel';
import { useBackupsPanel } from '../../backups/store/backups-panel';
import { usePasteImportPanel } from '../../imports/store/paste-import-panel';
import { useUpdateBuilds } from '../api/use-builds';
import { saveErrorMessage } from '../lib/save-state';
import { useBuilderStore } from '../store/builder-store';
import { SaveStateChip } from './save-state-chip';

const PublishDialog = lazy(() =>
  import('../../gallery/components/publish-dialog').then(module => ({ default: module.PublishDialog })),
);

type ProjectMenuProps = {
  /** Whether the build has something for the game plan to check. */
  showGamePlan: boolean;
  onSave: () => void;
  onOpenReadiness: () => void;
  onOpenGamePlan: () => void;
  onExport: (format: 'png' | 'svg') => void;
  onStartTour: () => void;
};

/**
 * The open project in the canvas header: its name, whether it is saved, how
 * many problems the last validation found, and a menu of what concerns the
 * project as a whole (rename, history, readiness, game plan, save, export).
 */
export const ProjectMenu = memo(function ProjectMenu({
  showGamePlan,
  onSave,
  onOpenReadiness,
  onOpenGamePlan,
  onExport,
  onStartTour,
}: ProjectMenuProps) {
  const projectName = useBuilderStore(state => state.projectName);
  const buildId = useBuilderStore(state => state.currentBuildId);
  const saveState = useBuilderStore(state => state.saveState);
  const saveError = useBuilderStore(state => state.saveError);
  const serverReachable = useBuilderStore(state => state.serverReachable);
  const validationIssues = useBuilderStore(state => state.validationIssues);
  const openHistory = useHistoryPanel(state => state.setOpen);
  const openBackups = useBackupsPanel(state => state.setOpen);
  const openImport = usePasteImportPanel(state => state.setOpen);
  const simpleMode = useBuilderStore(state => state.simpleMode);
  const updateBuilds = useUpdateBuilds();
  const [renaming, setRenaming] = useState(false);
  const [publishing, setPublishing] = useState(false);

  const issues = useMemo(() => {
    const errors = validationIssues.filter(issue => issue.type === 'error').length;
    const warnings = validationIssues.length - errors;
    if (errors > 0) return { text: plural(errors, 'error'), className: 'text-destructive' };
    if (warnings > 0) return { text: plural(warnings, 'warning'), className: 'text-status-warn' };
    return null;
  }, [validationIssues]);

  // The name travels with every save, so a rename is the next save with the
  // new name: one save path, and the revision stays the store's own.
  const rename = async (name: string) => {
    const store = useBuilderStore.getState();
    const buildId = store.currentBuildId;
    const before = store.projectName;
    store.setProjectName(name);
    try {
      await store.reassignAllIPs();
      updateBuilds(builds => builds.map(build => (build.id === buildId ? { ...build, name } : build)));
      toast.success('Project renamed');
    } catch (err) {
      // A conflict loads the server's build, name included; anything else
      // leaves the server with the old name, and so must the canvas.
      const now = useBuilderStore.getState();
      if (now.currentBuildId === buildId && now.projectName === name) now.setProjectName(before);
      toast.error(saveErrorMessage(err, 'Failed to rename the project'));
    }
  };

  return (
    <div className="builder-project-title builder-glass-panel flex h-12 min-w-0 flex-col justify-center px-1 py-1">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            title="Project menu"
            className="flex min-w-0 items-center gap-1 rounded px-2 text-left text-sm font-semibold leading-none hover:cursor-pointer hover:bg-accent focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
          >
            <span className="builder-project-name truncate">{projectName || 'Untitled project'}</span>
            <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-72 max-w-[calc(100vw-2rem)]">
          <DropdownMenuItem onClick={() => setRenaming(true)}>
            <PencilLine className="mr-2 size-4" /> Rename
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => openHistory(true)}>
            <History className="mr-2 size-4" /> History
          </DropdownMenuItem>
          {!simpleMode && (
            <>
              <DropdownMenuItem onClick={() => openBackups(true)}>
                <ArchiveRestore className="mr-2 size-4" /> Backups
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => openImport(true)}>
                <ScanSearch className="mr-2 size-4" /> Import devices…
              </DropdownMenuItem>
            </>
          )}
          <DropdownMenuItem onClick={onOpenReadiness}>
            <ClipboardCheck className="mr-2 size-4" /> Readiness report
            {issues && (
              <span className={cn('ml-auto pl-3 text-xs whitespace-nowrap', issues.className)}>{issues.text}</span>
            )}
          </DropdownMenuItem>
          {showGamePlan && (
            <DropdownMenuItem onClick={onOpenGamePlan}>
              <Gamepad2 className="mr-2 size-4" /> Game plan
            </DropdownMenuItem>
          )}
          <DropdownMenuItem onClick={() => setPublishing(true)} disabled={!buildId}>
            <Send className="mr-2 size-4" /> Publish to gallery…
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={onSave}>
            <Save className="mr-2 size-4" /> Save now
            <span className="ml-auto text-xs text-muted-foreground">Ctrl+S</span>
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => onExport('png')}>
            <ImageIcon className="mr-2 size-4" /> Export diagram (PNG)
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => onExport('svg')}>
            <ImageIcon className="mr-2 size-4" /> Export diagram (SVG)
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={onStartTour}>
            <MapIcon className="mr-2 size-4" /> Guided tour
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <div className="mt-1 flex min-w-0 items-center gap-2 px-2">
        <SaveStateChip state={saveState} error={saveError} reachable={serverReachable} onRetry={onSave} />
        {issues && (
          <button
            type="button"
            onClick={onOpenReadiness}
            title="Open the readiness report"
            className={cn(
              'shrink-0 rounded text-[10px] leading-none hover:cursor-pointer hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring',
              issues.className,
            )}
          >
            {issues.text}
          </button>
        )}
      </div>

      {publishing && buildId && (
        <Suspense fallback={null}>
          <PublishDialog buildId={buildId} projectName={projectName} onClose={() => setPublishing(false)} />
        </Suspense>
      )}

      {renaming && (
        <RenameDialog
          current={projectName}
          onClose={() => setRenaming(false)}
          onRename={name => {
            setRenaming(false);
            void rename(name);
          }}
        />
      )}
    </div>
  );
});

function RenameDialog({
  current,
  onClose,
  onRename,
}: {
  current: string;
  onClose: () => void;
  onRename: (name: string) => void;
}) {
  const [value, setValue] = useState(current);
  const name = value.trim();

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!name) return;
    if (name === current) onClose();
    else onRename(name);
  };

  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit}>
          <DialogHeader>
            <DialogTitle>Rename project</DialogTitle>
            <DialogDescription>The name shows in your projects and on share links.</DialogDescription>
          </DialogHeader>
          <Input
            aria-label="Project name"
            value={value}
            onChange={event => setValue(event.target.value)}
            maxLength={255}
            autoFocus
            className="my-4"
          />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={!name}>
              Rename
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
