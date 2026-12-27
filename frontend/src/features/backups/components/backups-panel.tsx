import { useId, useMemo, useState } from 'react';
import { Pencil, Trash2 } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { TickBox } from '@/components/ui/tick-box';
import { useBuilderStore } from '@/features/builder/store/builder-store';
import { useWindowedRows, WINDOWED_ROW_ATTRIBUTE } from '@/features/table-view/hooks/use-windowed-rows';
import { plural } from '@/lib/format';
import { cn } from '@/lib/utils';
import type { HardwareNode } from '@/types';
import {
  useBackupReport,
  type BackupHolder,
  type BackupIssue,
  type BackupJob,
  type BackupSchedule,
  type BackupTool,
} from '../api/backups';
import { removeJob, stopChecking, upsertJob } from '../lib/backup-writes';
import { guestHoldsData, nodeHoldsData } from '../lib/holds-data';
import { useBackupsPanel } from '../store/backups-panel';
import { randomUUID } from '../../../lib/uuid';

const NO_JOBS: readonly BackupJob[] = [];
const MAX_NAME = 80;
const SELECT_CLASS =
  'h-9 w-full rounded-md border border-input bg-background px-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50';

const TOOLS: { value: BackupTool; label: string }[] = [
  { value: 'restic', label: 'restic' },
  { value: 'pbs', label: 'Proxmox Backup Server' },
  { value: 'other', label: 'Other' },
];
const SCHEDULES: { value: BackupSchedule; label: string }[] = [
  { value: 'hourly', label: 'Hourly' },
  { value: 'daily', label: 'Daily' },
  { value: 'weekly', label: 'Weekly' },
  { value: 'monthly', label: 'Monthly' },
];
const SCHEDULE_WORDS: Record<BackupSchedule, string> = {
  hourly: 'every hour',
  daily: 'every day',
  weekly: 'every week',
  monthly: 'every month',
};
const KEEP_LIMITS = { daily: 365, weekly: 104, monthly: 120 } as const;
/** The height of a holder row in `.app-table`, before one is measured. */
const HOLDER_ROW_PX = 41;
const EXTERNAL = 'external';

/** The Proxmox host rule of the generated files (services: proxmox_hosts). */
function isProxmoxHost(node: HardwareNode): boolean {
  const details = node.details as Record<string, unknown> | undefined;
  return (
    !!details &&
    ((typeof details.proxmox_node === 'string' && details.proxmox_node !== '') ||
      details.server_profile === 'hypervisor' ||
      details.hypervisor_enabled === true)
  );
}

type Choice = { id: string; label: string };

/** What a job may back up and where to: read from the canvas, so new devices show at once. */
function useChoices() {
  const nodes = useBuilderStore(useShallow(state => state.hardwareNodes));
  return useMemo(() => {
    const sources: Choice[] = [];
    const targets: Choice[] = [];
    const names = new Map<string, string>();
    for (const node of [...nodes].sort((a, b) => a.name.localeCompare(b.name))) {
      names.set(node.id, node.name);
      if (nodeHoldsData(node.type, node.details) || isProxmoxHost(node)) {
        sources.push({ id: node.id, label: node.name });
      }
      if (node.ip) targets.push({ id: `node:${node.id}`, label: node.name });
      for (const vm of [...(node.vms ?? [])].sort((a, b) => a.name.localeCompare(b.name))) {
        const label = `${vm.name} on ${node.name}`;
        names.set(vm.id, label);
        if (guestHoldsData(vm)) sources.push({ id: vm.id, label });
        if (vm.ip) targets.push({ id: `guest:${vm.id}`, label });
      }
    }
    return { sources, targets, names };
  }, [nodes]);
}

function newJob(): BackupJob {
  return {
    id: randomUUID(),
    name: '',
    sources: [],
    target: { kind: 'external', label: '', offsite: true },
    tool: 'restic',
    schedule: 'daily',
    keep: { daily: 7, weekly: 4, monthly: 6 },
  };
}

function targetValue(job: BackupJob): string {
  return job.target.kind === 'external' ? EXTERNAL : `${job.target.kind}:${job.target.id ?? ''}`;
}

/** The reason a job would be refused, or null. */
function jobProblem(job: BackupJob): string | null {
  const name = job.name.trim();
  if (name === '' || [...name].length > MAX_NAME) return 'Give the job a name of 1 to 80 characters.';
  if (job.sources.length === 0) return 'Tick at least one thing to back up.';
  if (job.target.kind === 'external') {
    const label = job.target.label?.trim() ?? '';
    if (label === '' || [...label].length > MAX_NAME) return 'Name the place the backups go to.';
  } else if (!job.target.id) {
    return 'Choose where the backups go.';
  }
  return null;
}

function JobForm({
  initial,
  locked,
  onDone,
}: {
  initial: BackupJob;
  locked: boolean;
  onDone: () => void;
}) {
  const id = useId();
  const { sources, targets, names } = useChoices();
  const [job, setJob] = useState(initial);
  const [tried, setTried] = useState(false);
  const problem = jobProblem(job);
  // Sources that are no longer offered stay tickable, so an edit does not drop them silently.
  const sourceChoices = useMemo(() => {
    const offered = new Set(sources.map(s => s.id));
    const kept = initial.sources
      .filter(s => !offered.has(s))
      .map(s => ({ id: s, label: names.get(s) ?? 'A device no longer in the plan' }));
    return [...sources, ...kept];
  }, [sources, names, initial.sources]);

  const save = () => {
    setTried(true);
    if (problem) return;
    const target =
      job.target.kind === 'external'
        ? { kind: 'external' as const, label: job.target.label!.trim(), offsite: job.target.offsite ?? true }
        : { kind: job.target.kind, id: job.target.id };
    if (upsertJob({ ...job, name: job.name.trim(), target })) onDone();
  };

  const setKeep = (key: keyof BackupJob['keep'], raw: string) => {
    const value = Math.max(0, Math.min(KEEP_LIMITS[key], Math.trunc(Number(raw) || 0)));
    setJob(prev => ({ ...prev, keep: { ...prev.keep, [key]: value } }));
  };

  return (
    <form
      aria-label="Backup job"
      className="space-y-4 rounded-lg border p-4 text-sm"
      onSubmit={event => {
        event.preventDefault();
        save();
      }}
    >
      <div className="space-y-1">
        <label htmlFor={`${id}-name`} className="text-xs text-muted-foreground">
          Name
        </label>
        <Input
          id={`${id}-name`}
          value={job.name}
          maxLength={MAX_NAME}
          disabled={locked}
          placeholder="Nightly to the NAS"
          onChange={event => setJob(prev => ({ ...prev, name: event.target.value }))}
        />
      </div>

      <fieldset className="space-y-1">
        <legend className="text-xs text-muted-foreground">What it backs up</legend>
        {sourceChoices.length === 0 ? (
          <p className="text-muted-foreground">Nothing on the canvas holds data yet.</p>
        ) : (
          <ul className="grid max-h-60 gap-1 overflow-y-auto sm:grid-cols-2">
            {sourceChoices.map(choice => (
              <li key={choice.id}>
                <label className="flex items-center gap-2">
                  <TickBox
                    checked={job.sources.includes(choice.id)}
                    disabled={locked}
                    onChange={event =>
                      setJob(prev => ({
                        ...prev,
                        sources: event.target.checked
                          ? [...prev.sources, choice.id]
                          : prev.sources.filter(s => s !== choice.id),
                      }))
                    }
                  />
                  {choice.label}
                </label>
              </li>
            ))}
          </ul>
        )}
      </fieldset>

      <div className="grid gap-3 sm:grid-cols-3">
        <div className="space-y-1">
          <label htmlFor={`${id}-target`} className="text-xs text-muted-foreground">
            Stores to
          </label>
          <select
            id={`${id}-target`}
            className={SELECT_CLASS}
            value={targetValue(job)}
            disabled={locked}
            onChange={event => {
              const value = event.target.value;
              setJob(prev => {
                if (value === EXTERNAL) {
                  return { ...prev, target: { kind: 'external', label: '', offsite: true } };
                }
                const [kind, targetId] = value.split(':') as ['node' | 'guest', string];
                return { ...prev, target: { kind, id: targetId } };
              });
            }}
          >
            {job.target.kind !== 'external' &&
              !targets.some(t => t.id === targetValue(job)) && (
                <option value={targetValue(job)}>
                  {job.target.id ? 'A device no longer in the plan' : 'Choose…'}
                </option>
              )}
            {targets.map(target => (
              <option key={target.id} value={target.id}>
                {target.label}
              </option>
            ))}
            <option value={EXTERNAL}>Somewhere else…</option>
          </select>
        </div>
        <div className="space-y-1">
          <label htmlFor={`${id}-tool`} className="text-xs text-muted-foreground">
            Tool
          </label>
          <select
            id={`${id}-tool`}
            className={SELECT_CLASS}
            value={job.tool}
            disabled={locked}
            onChange={event => setJob(prev => ({ ...prev, tool: event.target.value as BackupTool }))}
          >
            {TOOLS.map(tool => (
              <option key={tool.value} value={tool.value}>
                {tool.label}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1">
          <label htmlFor={`${id}-schedule`} className="text-xs text-muted-foreground">
            Schedule
          </label>
          <select
            id={`${id}-schedule`}
            className={SELECT_CLASS}
            value={job.schedule}
            disabled={locked}
            onChange={event =>
              setJob(prev => ({ ...prev, schedule: event.target.value as BackupSchedule }))
            }
          >
            {SCHEDULES.map(schedule => (
              <option key={schedule.value} value={schedule.value}>
                {schedule.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      {job.target.kind === 'external' && (
        <div className="flex flex-wrap items-end gap-4">
          <div className="min-w-56 flex-1 space-y-1">
            <label htmlFor={`${id}-label`} className="text-xs text-muted-foreground">
              Label
            </label>
            <Input
              id={`${id}-label`}
              value={job.target.label ?? ''}
              maxLength={MAX_NAME}
              disabled={locked}
              placeholder="Backblaze B2"
              onChange={event =>
                setJob(prev => ({ ...prev, target: { ...prev.target, label: event.target.value } }))
              }
            />
          </div>
          <label className="flex h-9 items-center gap-2">
            <TickBox
              checked={job.target.offsite ?? true}
              disabled={locked}
              onChange={event =>
                setJob(prev => ({ ...prev, target: { ...prev.target, offsite: event.target.checked } }))
              }
            />
            Off site
          </label>
        </div>
      )}

      <div className="grid grid-cols-3 gap-3">
        {(['daily', 'weekly', 'monthly'] as const).map(key => (
          <div key={key} className="space-y-1">
            <label htmlFor={`${id}-keep-${key}`} className="text-xs text-muted-foreground">
              Keep {key}
            </label>
            <Input
              id={`${id}-keep-${key}`}
              type="number"
              min={0}
              max={KEEP_LIMITS[key]}
              step={1}
              className="font-mono"
              value={job.keep[key]}
              disabled={locked}
              onChange={event => setKeep(key, event.target.value)}
            />
          </div>
        ))}
      </div>

      {tried && problem && (
        <p role="alert" className="text-xs text-destructive">
          {problem}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" size="sm" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" size="sm" disabled={locked}>
          Save job
        </Button>
      </div>
    </form>
  );
}

const ISSUE_LEVELS = {
  error: { word: 'Error', dot: 'bg-destructive' },
  warning: { word: 'Warning', dot: 'bg-status-warn' },
  info: { word: 'Note', dot: 'bg-muted-foreground' },
} as const;

function IssueList({ issues }: { issues: readonly BackupIssue[] }) {
  if (issues.length === 0) {
    return <p className="text-sm text-muted-foreground">No issue: every holder of data is covered.</p>;
  }
  return (
    <ul className="border-t text-sm">
      {issues.map((issue, index) => {
        const { word, dot } = ISSUE_LEVELS[issue.level];
        return (
          <li
            key={`${index}-${issue.message}`}
            className={cn('border-b py-2', issue.level === 'info' && 'text-muted-foreground')}
          >
            <span aria-hidden="true" className={cn('mr-2 inline-block size-1.5 -translate-y-0.5 rounded-full', dot)} />
            <span className="sr-only">{word}: </span>
            {issue.message}
          </li>
        );
      })}
    </ul>
  );
}

/**
 * Every holder of data, in a scroller of its own: a large build has a thousand,
 * so only the rows in view are drawn.
 */
function HoldersTable({ holders, names }: { holders: readonly BackupHolder[]; names: ReadonlyMap<string, string> }) {
  const { ref, onScroll, start, end, padTop, padBottom } = useWindowedRows(holders.length, HOLDER_ROW_PX);
  return (
    <div
      ref={ref}
      onScroll={onScroll}
      role="region"
      aria-label="What holds data"
      tabIndex={0}
      className="max-h-80 overflow-auto"
      style={{ overflowAnchor: 'none' }}
    >
      <table className="app-table app-table-sticky">
        <thead>
          <tr>
            <th scope="col" className="left-0 z-10">
              Name
            </th>
            <th scope="col">Machine</th>
            <th scope="col" className="is-end">
              Copies
            </th>
            <th scope="col">Other machine</th>
            <th scope="col" className="pr-1">
              Off site
            </th>
          </tr>
        </thead>
        <tbody>
          {padTop > 0 && (
            <tr aria-hidden="true" style={{ height: padTop }}>
              <td colSpan={5} />
            </tr>
          )}
          {holders.slice(start, end).map(holder => (
            <tr key={holder.id} {...{ [WINDOWED_ROW_ATTRIBUTE]: '' }}>
              <th scope="row" className="sticky left-0 bg-background">
                {holder.name}
              </th>
              <td>{names.get(holder.machine_id) ?? '—'}</td>
              <td className="is-figure is-end">{holder.copies}</td>
              <td>{holder.other_machine ? 'Yes' : 'No'}</td>
              <td className="pr-1">{holder.offsite ? 'Yes' : 'No'}</td>
            </tr>
          ))}
          {padBottom > 0 && (
            <tr aria-hidden="true" style={{ height: padBottom }}>
              <td colSpan={5} />
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

/** What the dialog holds; mounted only while it is open, so nothing here runs during a drag. */
function BackupsBody() {
  const { data: report, isLoading, isError } = useBackupReport();
  const ready = useBuilderStore(state => state.buildStatus === 'ready');
  const reviewing = useBuilderStore(state => state.proposalPreview !== null);
  const unsaved = useBuilderStore(state => state.saveState === 'unsaved' || state.saveState === 'saving');
  const settings = useBuilderStore(state => state.buildSettings.backups);
  const jobs = settings?.jobs ?? NO_JOBS;
  const enabled = settings !== undefined;
  // A review never touches the live build, and a build that is not loaded is not saved.
  const locked = reviewing || !ready;
  const { names } = useChoices();
  const [editing, setEditing] = useState<BackupJob | null>(null);

  const targetName = (job: BackupJob) =>
    job.target.kind === 'external'
      ? (job.target.label ?? '')
      : (names.get(job.target.id ?? '') ?? 'a device no longer in the plan');

  return (
    <>
      <DialogHeader className="border-b py-4 pl-6 pr-12 text-left">
        <DialogTitle>Backup plan</DialogTitle>
        <DialogDescription>
          What is copied where and how often. Every holder of data should have three copies, on two
          machines, with one off site. Jobs are saved with the build.
        </DialogDescription>
      </DialogHeader>

      <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-6 py-5">
        {reviewing && (
          <p className="text-sm text-muted-foreground">
            A proposal or a comparison of versions is on the canvas. Close it to change the backup
            plan.
          </p>
        )}
        {!ready && (
          <p className="text-sm text-muted-foreground">
            The build is not loaded yet. Its backups show once it is.
          </p>
        )}
        {ready && unsaved && (
          <p className="text-sm text-muted-foreground">
            Saving your changes. The checks update when they are saved.
          </p>
        )}
        {ready && isLoading && !report && (
          <p className="text-sm text-muted-foreground">Reading the backup plan...</p>
        )}
        {ready && isError && !report && (
          <p className="text-sm text-destructive">
            The backup plan could not be loaded. Save the build and open it again.
          </p>
        )}

        <section className="space-y-2">
          <h3 className="text-base font-semibold">Jobs</h3>
          {!enabled && !editing && (
            <div className="app-empty-state space-y-3 p-4 text-sm">
              <p>
                Backups are not checked yet. A job copies the devices and guests you choose to another
                machine or a service such as Backblaze B2, on a schedule. Add one, and the plan checks that
                everything holding data has three copies, one of them off site.
              </p>
              <Button size="sm" disabled={locked} onClick={() => setEditing(newJob())}>
                Add a job
              </Button>
            </div>
          )}
          {enabled && (
            <ul className="border-t text-sm">
              {jobs.length === 0 && <li className="border-b py-2 text-muted-foreground">No job yet.</li>}
              {jobs.map(job => (
                <li key={job.id} className="flex items-center gap-3 border-b py-1.5">
                  <span className="min-w-0">
                    <span className="block font-medium">{job.name}</span>
                    <span className="block text-muted-foreground">
                      {plural(job.sources.length, 'source')} to {targetName(job)}, {SCHEDULE_WORDS[job.schedule]}
                    </span>
                  </span>
                  <span className="ml-auto flex shrink-0 gap-1">
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={locked}
                      aria-label={`Edit ${job.name}`}
                      onClick={() => setEditing(job)}
                    >
                      <Pencil className="size-4" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={locked}
                      aria-label={`Remove ${job.name}`}
                      onClick={() => removeJob(job.id)}
                    >
                      <Trash2 className="size-4" />
                    </Button>
                  </span>
                </li>
              ))}
            </ul>
          )}
          {enabled && !editing && (
            <Button size="sm" variant="outline" disabled={locked} onClick={() => setEditing(newJob())}>
              Add a job
            </Button>
          )}
          {editing && (
            <JobForm
              key={editing.id}
              initial={editing}
              locked={locked}
              onDone={() => setEditing(null)}
            />
          )}
        </section>

        {report && enabled && (
          <section className="space-y-2">
            <h3 className="text-base font-semibold">Issues</h3>
            <IssueList issues={report.issues} />
          </section>
        )}

        {report && (
          <section className="space-y-2">
            <h3 className="text-base font-semibold">What holds data</h3>
            {report.holders.length === 0 ? (
              <p className="text-sm text-muted-foreground">Nothing in the plan holds data yet.</p>
            ) : (
              <HoldersTable holders={report.holders} names={names} />
            )}
          </section>
        )}
      </div>

      {enabled && (
        <DialogFooter className="border-t px-6 py-3">
          <Button variant="outline" size="sm" disabled={locked} onClick={() => stopChecking()}>
            Stop checking backups
          </Button>
        </DialogFooter>
      )}
    </>
  );
}

/**
 * The backup plan of the open build. Every edit goes to the builder store, and
 * the autosave saves it; the checks come from the server and follow each saved
 * revision.
 */
export function BackupsPanel() {
  const open = useBackupsPanel(state => state.open);
  const setOpen = useBackupsPanel(state => state.setOpen);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="flex max-h-[calc(100dvh-2rem)] w-[calc(100vw-2rem)] max-w-4xl flex-col gap-0 overflow-hidden p-0 sm:max-h-[88vh]">
        {open && <BackupsBody />}
      </DialogContent>
    </Dialog>
  );
}
