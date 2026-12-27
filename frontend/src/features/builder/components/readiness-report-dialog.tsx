import { memo, useMemo, useState } from 'react';
import type { Edge } from '@xyflow/react';
import { useQuery } from '@tanstack/react-query';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../../../components/ui/dialog';
import { Button } from '../../../components/ui/button';
import { formatMemory, plural } from '../../../lib/format';
import { cn } from '../../../lib/utils';
import type { HardwareNode, HardwareNodeValidationIssue } from '../../../types';
import { trafficApi } from '../../traffic/api/traffic';
import { useBackupReport } from '../../backups/api/backups';
import { useBuilderStore } from '../store/builder-store';
import { dnsServersFrom, singlePointsOfFailure, type DnsServer, type Spof } from '../lib/resilience/blast-radius';
import {
  computeReadinessReport,
  issueSection,
  type ActionItem,
  type ReadinessReport,
  type ReadinessSectionId,
} from '../lib/readiness';

type ReadinessReportDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  hardwareNodes: HardwareNode[];
  edges: Edge[];
  validationIssues: HardwareNodeValidationIssue[];
  onGenerateConfig: () => void;
  /** What the owner's own spare hardware would fix, each in a sentence. */
  hints?: string[];
};

/** The status token of a score: fine, needs a look, failing. */
function scoreTone(score: number) {
  if (score >= 80) return 'bg-status-ok';
  if (score >= 55) return 'bg-status-warn';
  return 'bg-destructive';
}

const ACTION_DOT: Partial<Record<ActionItem['tone'], string>> = {
  critical: 'bg-destructive',
  warning: 'bg-status-warn',
};

function formatStorage(gb: number) {
  if (gb >= 1000) return `${Math.round((gb / 1000) * 10) / 10} TB`;
  return `${Math.round(gb)} GB`;
}

/**
 * The DNS servers of the build, for the failure checks. Kept under a query key
 * of its own: the canvas observes the traffic report's key for the blast
 * radius, and a result arriving there would render the whole canvas again.
 */
function useDnsServers(active: boolean) {
  const buildId = useBuilderStore(state => state.currentBuildId);
  const revision = useBuilderStore(state => state.currentRevision);
  const ready = useBuilderStore(state => state.buildStatus === 'ready');
  return useQuery({
    queryKey: ['readiness-dns', buildId, revision],
    queryFn: async () => dnsServersFrom(await trafficApi.get(buildId!)),
    enabled: active && ready && !!buildId,
    staleTime: Infinity,
    placeholderData: (previous, previousQuery) =>
      previousQuery?.queryKey[1] === buildId ? previous : undefined,
  }).data;
}

const NO_DNS: DnsServer[] = [];

export const ReadinessReportDialog = memo(function ReadinessReportDialog({
  open,
  onOpenChange,
  hardwareNodes,
  edges,
  validationIssues,
  onGenerateConfig,
  hints = [],
}: ReadinessReportDialogProps) {
  // Nothing is fetched or computed while the dialog is closed.
  // A simple account plans no backups, so they are neither fetched nor scored.
  const simple = useBuilderStore(state => state.simpleMode);
  const dnsServers = useDnsServers(open) ?? NO_DNS;
  const backupQuery = useBackupReport(open && !simple);
  const backupReport = backupQuery.isError ? 'failed' : (backupQuery.data ?? null);

  const computed = useMemo(() => {
    if (!open) return null;
    const spofs = singlePointsOfFailure({ nodes: hardwareNodes, edges, dnsServers });
    const report = computeReadinessReport({
      hardwareNodes,
      edges,
      validationIssues,
      spofs,
      backups: backupReport,
      simple,
    });
    return { report, spofs };
  }, [open, hardwareNodes, edges, validationIssues, dnsServers, backupReport, simple]);

  const show = (nodeId: string) => {
    const store = useBuilderStore.getState();
    store.requestCanvasFocus([nodeId]);
    store.selectNode(nodeId);
    onOpenChange(false);
  };

  const whatIfFails = (nodeId: string) => {
    useBuilderStore.getState().startBlastRadius(nodeId);
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[calc(100dvh-2rem)] w-[calc(100vw-2rem)] max-w-3xl flex-col gap-0 overflow-hidden p-0 sm:max-h-[88vh]">
        {computed && (
          <ReadinessBody
            report={computed.report}
            spofs={computed.spofs}
            validationIssues={validationIssues}
            hints={hints}
            onShow={show}
            onWhatIf={whatIfFails}
            onGenerateConfig={onGenerateConfig}
          />
        )}
      </DialogContent>
    </Dialog>
  );
});

function ScoreBar({ score, label }: { score: number; label: string }) {
  return (
    <div
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={score}
      className="h-1 w-14 overflow-hidden rounded-full bg-muted"
    >
      {/* A sliver stays at 0, so a failing score still shows its colour. */}
      <div className={cn('h-full', scoreTone(score))} style={{ width: `${Math.max(score, 4)}%` }} />
    </div>
  );
}

function SectionHeading({ id, children }: { id: string; children: string }) {
  return (
    <h3 id={id} className="mb-2 text-base font-semibold">
      {children}
    </h3>
  );
}

function ActionButtons({
  nodeId,
  failure,
  name,
  onShow,
  onWhatIf,
}: {
  nodeId: string;
  failure?: boolean;
  name?: string;
  onShow: (nodeId: string) => void;
  onWhatIf: (nodeId: string) => void;
}) {
  return (
    <span className="flex shrink-0 flex-wrap justify-end gap-1.5">
      <Button
        variant="outline"
        size="sm"
        className="h-7 px-2.5 text-xs"
        aria-label={name ? `Show ${name}` : undefined}
        onClick={() => onShow(nodeId)}
      >
        Show
      </Button>
      {failure && (
        <Button
          variant="outline"
          size="sm"
          className="h-7 px-2.5 text-xs"
          aria-label={name ? `What if ${name} fails?` : undefined}
          onClick={() => onWhatIf(nodeId)}
        >
          What if it fails?
        </Button>
      )}
    </span>
  );
}

/** One readiness section's issues; the list is rendered only while it is open. */
function IssueGroup({ label, issues }: { label: string; issues: HardwareNodeValidationIssue[] }) {
  const [open, setOpen] = useState(false);
  return (
    <details className="border-b py-2 text-sm" onToggle={event => setOpen(event.currentTarget.open)}>
      <summary className="cursor-pointer">
        {label} <span className="text-muted-foreground">({plural(issues.length, 'issue')})</span>
      </summary>
      {open && (
        <ul className="mt-2 space-y-1 pl-4 text-muted-foreground">
          {issues.map((issue, index) => (
            <li key={`${index}:${issue.message}`} className="list-disc">
              {issue.message}
            </li>
          ))}
        </ul>
      )}
    </details>
  );
}

function ReadinessBody({
  report,
  spofs,
  validationIssues,
  hints,
  onShow,
  onWhatIf,
  onGenerateConfig,
}: {
  report: ReadinessReport;
  spofs: Spof[];
  validationIssues: HardwareNodeValidationIssue[];
  hints: string[];
  onShow: (nodeId: string) => void;
  onWhatIf: (nodeId: string) => void;
  onGenerateConfig: () => void;
}) {
  const issuesBySection = useMemo(() => {
    const map = new Map<ReadinessSectionId, HardwareNodeValidationIssue[]>();
    for (const issue of validationIssues) {
      const id = issueSection(issue);
      const list = map.get(id) ?? [];
      list.push(issue);
      map.set(id, list);
    }
    return map;
  }, [validationIssues]);

  const { stats } = report;
  const resources: [string, string][] = [
    ['Devices', `${plural(stats.totalNodes, 'device')}, ${plural(stats.edgeCount, 'connection')}`],
    ['Addresses', `${stats.networkNodes - stats.missingIPCount} / ${stats.networkNodes}`],
    ['CPU', `${Math.round(stats.usedCpu * 10) / 10} / ${Math.round(stats.cpuCapacity * 10) / 10} cores`],
    ['Memory', `${formatMemory(stats.usedRamMb)} / ${formatMemory(stats.ramCapacityMb)}`],
    ['Storage', `${formatStorage(stats.usedStorageGb)} / ${formatStorage(stats.storageCapacityGb)}`],
    ['Power', stats.totalPowerWatts > 0 ? `${Math.round(stats.totalPowerWatts)} W` : '—'],
    [
      'Checks',
      `${plural(stats.validationErrorCount, 'error')}, ${plural(stats.validationWarningCount, 'warning')}`,
    ],
  ];

  return (
    <>
      <DialogHeader className="flex-row items-start justify-between gap-4 space-y-0 border-b py-4 pl-6 pr-12 text-left">
        <div className="min-w-0 space-y-1">
          <DialogTitle className="text-xl">Readiness report</DialogTitle>
          <DialogDescription>{report.headline}</DialogDescription>
        </div>
        <div className="shrink-0 text-right">
          <div className="text-2xl font-semibold leading-none">{report.grade}</div>
          <div className="app-figure mt-1 text-xs text-muted-foreground">{report.score} / 100</div>
          <div className="mt-1.5 flex justify-end">
            <ScoreBar score={report.score} label="Overall score" />
          </div>
        </div>
      </DialogHeader>

      <div className="min-h-0 flex-1 space-y-7 overflow-y-auto px-6 py-5">
        <section aria-labelledby="readiness-next">
          <SectionHeading id="readiness-next">What to do next</SectionHeading>
          <ol className="border-t text-sm">
            {report.actions.map((action, index) => {
              const dot = ACTION_DOT[action.tone];
              return (
                <li
                  key={`${index}:${action.label}`}
                  className="flex flex-wrap items-baseline gap-x-3 gap-y-1.5 border-b py-2.5"
                >
                  <span className="app-figure w-4 shrink-0 text-muted-foreground">{index + 1}.</span>
                  <span className="min-w-0 flex-1 basis-56">
                    {dot && (
                      <span
                        aria-hidden="true"
                        className={cn('mr-2 inline-block size-1.5 -translate-y-0.5 rounded-full', dot)}
                      />
                    )}
                    {action.label}
                  </span>
                  {action.nodeId && (
                    <span className="ml-auto">
                      <ActionButtons
                        nodeId={action.nodeId}
                        failure={action.failure}
                        onShow={onShow}
                        onWhatIf={onWhatIf}
                      />
                    </span>
                  )}
                </li>
              );
            })}
          </ol>
          {hints.length > 0 && (
            <div className="mt-3 text-sm">
              <p className="text-muted-foreground">From your inventory:</p>
              <ul className="mt-1 space-y-1 pl-4">
                {hints.map(hint => (
                  <li key={hint} className="list-disc">
                    {hint}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>

        <section aria-labelledby="readiness-scores">
          <SectionHeading id="readiness-scores">Scores</SectionHeading>
          <table className="app-table">
            <thead>
              <tr>
                <th scope="col">Section</th>
                <th scope="col" className="w-px">
                  Score
                </th>
                <th scope="col">What it found</th>
              </tr>
            </thead>
            <tbody>
              {report.sections.map(section => (
                <tr key={section.id}>
                  <th scope="row" className="whitespace-nowrap">
                    {section.label}
                  </th>
                  <td>
                    <span className="is-figure block">{section.score}</span>
                    <span className="mt-1 block">
                      <ScoreBar score={section.score} label={`${section.label} score`} />
                    </span>
                  </td>
                  <td className="text-muted-foreground">{section.message}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        <section aria-labelledby="readiness-spofs">
          <SectionHeading id="readiness-spofs">Single points of failure</SectionHeading>
          {spofs.length === 0 ? (
            <p className="text-sm text-muted-foreground">No single device takes two or more others down with it.</p>
          ) : (
            <table className="app-table">
              <thead>
                <tr>
                  <th scope="col">Device</th>
                  <th scope="col" className="is-end whitespace-normal sm:whitespace-nowrap">
                    Depend on it
                  </th>
                  <th scope="col" className="is-end w-px sm:w-auto">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {spofs.map(spof => (
                  <tr key={spof.nodeId}>
                    <th scope="row" className="break-words">
                      {spof.name}
                    </th>
                    <td className="is-figure is-end">{spof.impact}</td>
                    <td className="is-end w-px sm:w-auto">
                      <ActionButtons
                        nodeId={spof.nodeId}
                        failure
                        name={spof.name}
                        onShow={onShow}
                        onWhatIf={onWhatIf}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {spofs.length > 0 && (
            <p className="mt-2 text-xs text-muted-foreground">
              Depend on it: the devices and guests that stop or lose the network when it fails.
            </p>
          )}
        </section>

        <section aria-labelledby="readiness-resources">
          <SectionHeading id="readiness-resources">Resources</SectionHeading>
          <dl className="grid grid-cols-[auto_1fr] border-t text-sm">
            {resources.map(([label, value]) => (
              <div key={label} className="col-span-2 grid grid-cols-subgrid border-b py-2">
                <dt className="pr-6 text-muted-foreground">{label}</dt>
                <dd className="app-figure text-right">{value}</dd>
              </div>
            ))}
          </dl>
        </section>

        {validationIssues.length > 0 && (
          <section aria-labelledby="readiness-issues">
            <SectionHeading id="readiness-issues">Issues</SectionHeading>
            <div className="border-t">
              {report.sections.map(section => {
                const issues = issuesBySection.get(section.id);
                return issues ? <IssueGroup key={section.id} label={section.label} issues={issues} /> : null;
              })}
            </div>
          </section>
        )}
      </div>

      <DialogFooter className="border-t px-6 py-3">
        <Button onClick={onGenerateConfig}>Open Config Generator</Button>
      </DialogFooter>
    </>
  );
}
