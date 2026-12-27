import { memo, useMemo } from 'react';
import type { Edge } from '@xyflow/react';
import {
  AlertTriangle,
  Battery,
  ClipboardCheck,
  Cpu,
  Download,
  Gauge,
  Network,
  Plug,
  Route,
  Server,
  ShieldAlert,
  Zap,
  type LucideIcon,
} from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../../../components/ui/dialog';
import { Button } from '../../../components/ui/button';
import { Badge } from '../../../components/ui/badge';
import { Progress } from '../../../components/ui/progress';
import { formatMemory } from '../../../lib/format';
import { cn } from '../../../lib/utils';
import type { HardwareNode, HardwareNodeValidationIssue } from '../../../types';
import { useTrafficReport } from '../../traffic/api/traffic';
import { useBackupReport } from '../../backups/api/backups';
import { useBuilderStore } from '../store/builder-store';
import { dnsServersFrom, singlePointsOfFailure, type Spof } from '../lib/resilience/blast-radius';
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

const SECTION_ICONS: Record<ReadinessSectionId, LucideIcon> = {
  topology: Network,
  addressing: Route,
  capacity: Cpu,
  power: Plug,
  resilience: Battery,
  deployment: Server,
};

function sectionTone(score: number) {
  if (score >= 80) return 'text-emerald-500';
  if (score >= 55) return 'text-amber-500';
  return 'text-destructive';
}

function actionToneClass(tone: ActionItem['tone']) {
  if (tone === 'critical') return 'border-destructive/30 bg-destructive/10 text-destructive';
  if (tone === 'warning') return 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300';
  if (tone === 'success') return 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300';
  return 'border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300';
}

function formatStorage(gb: number) {
  if (gb >= 1000) return `${Math.round((gb / 1000) * 10) / 10} TB`;
  return `${Math.round(gb)} GB`;
}

function StatTile({
  label,
  value,
  icon: Icon,
}: {
  label: string;
  value: string;
  icon: LucideIcon;
}) {
  return (
    <div className="rounded-md border border-border/70 bg-muted/20 p-3">
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <Icon className="size-3.5" />
        <span>{label}</span>
      </div>
      <div className="mt-1 text-lg font-semibold tracking-tight">{value}</div>
    </div>
  );
}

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
  const trafficReport = useTrafficReport(open).data;
  const backupQuery = useBackupReport(open && !simple);
  const backupReport = backupQuery.isError ? 'failed' : (backupQuery.data ?? null);

  const computed = useMemo(() => {
    if (!open) return null;
    const spofs = singlePointsOfFailure({
      nodes: hardwareNodes,
      edges,
      dnsServers: dnsServersFrom(trafficReport),
    });
    const report = computeReadinessReport({
      hardwareNodes,
      edges,
      validationIssues,
      spofs,
      backups: backupReport,
      simple,
    });
    return { report, spofs };
  }, [open, hardwareNodes, edges, validationIssues, trafficReport, backupReport, simple]);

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
      <DialogContent className="max-h-[88vh] max-w-5xl overflow-y-auto p-0">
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

  const scoreColor =
    report.tone === 'success'
      ? 'text-emerald-500'
      : report.tone === 'warning'
        ? 'text-amber-500'
        : 'text-destructive';

  const scoreBar =
    report.tone === 'success'
      ? 'bg-emerald-500'
      : report.tone === 'warning'
        ? 'bg-amber-500'
        : 'bg-destructive';

  return (
    <>
      <div className="border-b bg-muted/20 px-6 py-5">
        <DialogHeader className="gap-3 sm:flex-row sm:items-start sm:justify-between sm:space-y-0">
          <div className="min-w-0 space-y-2">
            <Badge variant="outline" className="w-fit gap-1.5">
              <ClipboardCheck className="size-3.5" />
              Build Readiness
            </Badge>
            <div>
              <DialogTitle className="text-2xl">Deployment Readiness Report</DialogTitle>
              <DialogDescription>{report.headline}</DialogDescription>
            </div>
          </div>
          <div className="shrink-0 text-right">
            <div className={cn('text-5xl font-semibold leading-none tracking-tight', scoreColor)}>
              {report.grade}
            </div>
            <div className="mt-1 text-xs text-muted-foreground">{report.score}/100</div>
          </div>
        </DialogHeader>
        <Progress value={report.score} className="mt-5 h-2" indicatorClassName={scoreBar} />
      </div>

      <div className="space-y-6 px-6 py-5">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <StatTile icon={Network} label="Topology" value={`${report.stats.totalNodes} nodes / ${report.stats.edgeCount} links`} />
          <StatTile icon={Route} label="IP Coverage" value={`${report.stats.networkNodes - report.stats.missingIPCount}/${report.stats.networkNodes}`} />
          <StatTile icon={Cpu} label="Compute Load" value={`${report.stats.usedCpu}/${report.stats.cpuCapacity || 0} cores`} />
          <StatTile icon={Zap} label="Power Plan" value={report.stats.totalPowerWatts > 0 ? `${report.stats.totalPowerWatts} W` : 'Not set'} />
        </div>

        <div className="grid gap-4 lg:grid-cols-[1.2fr_0.8fr]">
          <section className="space-y-3">
            <div className="flex items-center gap-2 text-sm font-semibold">
              <Gauge className="size-4" />
              Planning Score
            </div>
            <div className="space-y-2">
              {report.sections.map(section => {
                const Icon = SECTION_ICONS[section.id];
                return (
                  <div key={section.id} className="rounded-md border border-border/70 p-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 text-sm font-medium">
                          <Icon className={cn('size-4', sectionTone(section.score))} />
                          <span>{section.label}</span>
                        </div>
                        <p className="mt-1 text-xs text-muted-foreground">{section.message}</p>
                      </div>
                      <span className={cn('font-mono text-sm font-semibold', sectionTone(section.score))}>
                        {section.score}
                      </span>
                    </div>
                    <Progress
                      value={section.score}
                      className="mt-3 h-1.5"
                      indicatorClassName={section.score >= 80 ? 'bg-emerald-500' : section.score >= 55 ? 'bg-amber-500' : 'bg-destructive'}
                    />
                  </div>
                );
              })}
            </div>
          </section>

          <section className="space-y-3">
            <div className="flex items-center gap-2 text-sm font-semibold">
              <AlertTriangle className="size-4" />
              Action Queue
            </div>
            <div className="space-y-2">
              {report.actions.map((action, index) => (
                <div
                  key={`${index}:${action.label}`}
                  className={cn(
                    'flex items-start justify-between gap-2 rounded-md border px-3 py-2 text-sm',
                    actionToneClass(action.tone),
                  )}
                >
                  <span className="min-w-0">{action.label}</span>
                  {action.nodeId && (
                    <Button
                      variant="outline"
                      size="sm"
                      className="h-6 shrink-0 px-2 text-xs"
                      onClick={() => onShow(action.nodeId!)}
                    >
                      Show
                    </Button>
                  )}
                </div>
              ))}
              {hints.map(hint => (
                <div key={hint} className={cn('rounded-md border px-3 py-2 text-sm', actionToneClass('info'))}>
                  {hint}
                </div>
              ))}
            </div>

            <div className="rounded-md border border-border/70 bg-muted/20 p-3">
              <div className="text-sm font-semibold">Resource Envelope</div>
              <div className="mt-2 grid gap-2 text-xs text-muted-foreground">
                <div className="flex justify-between gap-3">
                  <span>CPU</span>
                  <span className="font-mono text-foreground">
                    {report.stats.usedCpu}/{report.stats.cpuCapacity || 0} cores
                  </span>
                </div>
                <div className="flex justify-between gap-3">
                  <span>RAM</span>
                  <span className="font-mono text-foreground">
                    {formatMemory(report.stats.usedRamMb)} / {formatMemory(report.stats.ramCapacityMb)}
                  </span>
                </div>
                <div className="flex justify-between gap-3">
                  <span>Storage</span>
                  <span className="font-mono text-foreground">
                    {formatStorage(report.stats.usedStorageGb)} / {formatStorage(report.stats.storageCapacityGb)}
                  </span>
                </div>
                <div className="flex justify-between gap-3">
                  <span>Validation</span>
                  <span className="font-mono text-foreground">
                    {report.stats.validationErrorCount} errors / {report.stats.validationWarningCount} warnings
                  </span>
                </div>
              </div>
            </div>
          </section>
        </div>

        <section className="space-y-3" aria-label="Single points of failure">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <ShieldAlert className="size-4" />
            Single points of failure
          </div>
          {spofs.length === 0 ? (
            <p className="text-xs text-muted-foreground">No single device takes two or more others down with it.</p>
          ) : (
            <ul className="space-y-2">
              {spofs.map(spof => (
                <li
                  key={spof.nodeId}
                  className="flex items-center justify-between gap-3 rounded-md border border-border/70 px-3 py-2 text-sm"
                >
                  <span className="min-w-0 truncate">
                    {spof.name}
                    <span className="ml-2 text-xs text-muted-foreground">
                      <span className="font-mono">{spof.impact}</span> devices or guests depend on it
                    </span>
                  </span>
                  <span className="flex shrink-0 gap-1.5">
                    <Button variant="outline" size="sm" className="h-6 px-2 text-xs" onClick={() => onShow(spof.nodeId)}>
                      Show
                    </Button>
                    <Button variant="outline" size="sm" className="h-6 px-2 text-xs" onClick={() => onWhatIf(spof.nodeId)}>
                      What if it fails?
                    </Button>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>

        {validationIssues.length > 0 && (
          <section className="space-y-2" aria-label="Issues">
            <div className="flex items-center gap-2 text-sm font-semibold">
              <AlertTriangle className="size-4" />
              Issues
            </div>
            {report.sections.map(section => {
              const issues = issuesBySection.get(section.id);
              if (!issues) return null;
              return (
                <details key={section.id} className="rounded-md border border-border/70 px-3 py-2 text-sm">
                  <summary className="cursor-pointer font-medium">
                    {section.label} <span className="font-mono text-xs text-muted-foreground">{issues.length}</span>
                  </summary>
                  <ul className="mt-2 space-y-1 text-xs text-muted-foreground">
                    {issues.map((issue, index) => (
                      <li key={`${index}:${issue.message}`}>{issue.message}</li>
                    ))}
                  </ul>
                </details>
              );
            })}
          </section>
        )}
      </div>

      <DialogFooter className="border-t bg-muted/20 px-6 py-4">
        <Button onClick={onGenerateConfig}>
          <Download className="size-4" />
          Generate Config
        </Button>
      </DialogFooter>
    </>
  );
}
