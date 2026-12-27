import { useId, useMemo, useState } from 'react';
import { CircleAlert, Info, TriangleAlert } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { TickBox } from '@/components/ui/tick-box';
import { useBuilderStore } from '@/features/builder/store/builder-store';
import { Missing } from '@/features/table-view/components/cell-input';
import { cn } from '@/lib/utils';
import {
  INTERNET,
  useTrafficReport,
  type TrafficCell,
  type TrafficIssue,
  type TrafficRule,
  type TrafficZone,
} from '../api/traffic';
import { computeCells, pairKey } from '../lib/cells';
import { parsePortList } from '../lib/ports';
import { removeRule, upsertRule } from '../lib/traffic-writes';
import { useTrafficPanel } from '../store/traffic-panel';

/** A stable empty list for a build without rules (pitfall 37). */
const NO_RULES: readonly TrafficRule[] = [];
const MAX_COMMENT = 120;

function cellText(cell: TrafficCell): string {
  if (cell.allowed === 'all') return 'Allowed';
  if (cell.allowed === 'none') return 'Blocked';
  return cell.ports.join(', ');
}

/** Block or unblock one network's way to the Internet. */
function InternetEditor({
  zone,
  rule,
  locked,
}: {
  zone: TrafficZone;
  rule: TrafficRule | undefined;
  locked: boolean;
}) {
  const id = useId();
  const [comment, setComment] = useState(rule?.comment ?? '');
  const block = (next: string) =>
    upsertRule({ from: zone.id, to: INTERNET, action: 'block', ports: ['any'], comment: next });

  return (
    <div className="space-y-3 text-sm">
      <label className="flex items-center gap-2">
        <TickBox
          checked={!!rule}
          disabled={locked}
          onChange={event => {
            if (event.target.checked) block(comment);
            else removeRule(zone.id, INTERNET);
          }}
        />
        Block {zone.name} from the Internet
      </label>
      <div className="space-y-1">
        <label htmlFor={`${id}-comment`} className="text-xs text-muted-foreground">
          Comment
        </label>
        <Input
          id={`${id}-comment`}
          value={comment}
          maxLength={MAX_COMMENT}
          disabled={locked}
          onChange={event => setComment(event.target.value)}
          onBlur={() => {
            if (rule && comment.trim() !== (rule.comment ?? '')) block(comment);
          }}
        />
      </div>
    </div>
  );
}

/** Allow ports from one zone to another, or go back to the default. */
function PortsEditor({
  from,
  to,
  rule,
  locked,
  onDone,
}: {
  from: TrafficZone;
  to: TrafficZone;
  rule: TrafficRule | undefined;
  locked: boolean;
  onDone: () => void;
}) {
  const id = useId();
  const [ports, setPorts] = useState(rule?.ports.join(', ') ?? '');
  const [comment, setComment] = useState(rule?.comment ?? '');
  const [tried, setTried] = useState(false);
  const parsed = parsePortList(ports);
  const error = 'error' in parsed && (tried || ports.trim() !== '') ? parsed.error : null;

  const allow = () => {
    setTried(true);
    if ('error' in parsed) return;
    if (upsertRule({ from: from.id, to: to.id, action: 'allow', ports: parsed.tokens, comment })) {
      onDone();
    }
  };

  return (
    <form
      className="space-y-3 text-sm"
      onSubmit={event => {
        event.preventDefault();
        allow();
      }}
    >
      <p className="font-medium">
        {from.name} to {to.name}
      </p>
      <div className="space-y-1">
        <label htmlFor={`${id}-ports`} className="text-xs text-muted-foreground">
          Ports
        </label>
        <Input
          id={`${id}-ports`}
          value={ports}
          placeholder="tcp/443, udp/53, icmp or any"
          className="font-mono"
          disabled={locked}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-error` : undefined}
          onChange={event => setPorts(event.target.value)}
        />
        {error && (
          <p id={`${id}-error`} className="text-xs text-destructive">
            {error}
          </p>
        )}
      </div>
      <div className="space-y-1">
        <label htmlFor={`${id}-comment`} className="text-xs text-muted-foreground">
          Comment
        </label>
        <Input
          id={`${id}-comment`}
          value={comment}
          maxLength={MAX_COMMENT}
          disabled={locked}
          onChange={event => setComment(event.target.value)}
        />
      </div>
      <div className="flex justify-end gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={locked || !rule}
          onClick={() => {
            if (removeRule(from.id, to.id)) onDone();
          }}
        >
          Remove rule
        </Button>
        <Button type="submit" size="sm" disabled={locked}>
          Allow
        </Button>
      </div>
    </form>
  );
}

/** One cell of the matrix: what passes now, and the editor of its rule. */
function MatrixCell({
  from,
  to,
  cell,
  rule,
  locked,
}: {
  from: TrafficZone;
  to: TrafficZone;
  cell: TrafficCell;
  rule: TrafficRule | undefined;
  locked: boolean;
}) {
  const [open, setOpen] = useState(false);
  const text = cellText(cell);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          disabled={locked}
          aria-label={`From ${from.name} to ${to.name}: ${text}`}
          className={cn(
            '-mx-1.5 rounded-md px-1.5 py-0.5 text-left transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed',
            cell.allowed === 'ports' && 'font-mono text-[0.8125rem]',
            cell.source === 'default' ? 'text-muted-foreground' : 'font-medium',
          )}
        >
          {text}
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80">
        {to.id === INTERNET ? (
          <InternetEditor zone={from} rule={rule} locked={locked} />
        ) : (
          <PortsEditor
            from={from}
            to={to}
            rule={rule}
            locked={locked}
            onDone={() => setOpen(false)}
          />
        )}
      </PopoverContent>
    </Popover>
  );
}

const ISSUE_ICONS = {
  error: { Icon: CircleAlert, className: 'text-destructive' },
  warning: { Icon: TriangleAlert, className: 'text-status-warn' },
  info: { Icon: Info, className: 'text-muted-foreground' },
} as const;

function IssueList({ issues }: { issues: readonly TrafficIssue[] }) {
  if (issues.length === 0) return null;
  return (
    <ul className="space-y-1.5 text-sm">
      {issues.map((issue, index) => {
        const { Icon, className } = ISSUE_ICONS[issue.level];
        return (
          <li
            key={`${index}-${issue.message}`}
            className={cn('flex gap-2', issue.level === 'info' && 'text-muted-foreground')}
          >
            <Icon className={cn('mt-0.5 size-4 shrink-0', className)} aria-label={issue.level} />
            <span>{issue.message}</span>
          </li>
        );
      })}
    </ul>
  );
}

function ZoneList({ zones }: { zones: readonly TrafficZone[] }) {
  return (
    <div className="app-table-scroll">
      <table className="app-table [&_:is(td,th)]:whitespace-nowrap">
        <thead>
          <tr>
            <th scope="col" className="sticky left-0 z-[1] bg-background pr-4">
              Network
            </th>
            <th scope="col">Subnet</th>
            <th scope="col" className="is-end">
              Devices
            </th>
            <th scope="col">Services</th>
          </tr>
        </thead>
        <tbody>
          {zones.map(zone => (
            <tr key={zone.id}>
              <th scope="row" className="sticky left-0 z-[1] bg-background pr-4">
                {zone.name}
              </th>
              <td className="is-figure">{zone.subnet || <Missing />}</td>
              <td className="is-figure is-end">{zone.id === INTERNET ? <Missing /> : zone.members}</td>
              <td>
                {zone.services.length === 0 ? (
                  <Missing />
                ) : (
                  <ul className="space-y-0.5">
                    {zone.services.map(service => (
                      <li key={service.guest_id}>
                        {service.name}{' '}
                        <span className="font-mono text-[0.8125rem] text-muted-foreground">
                          {service.ports.join(', ')}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** What the dialog holds; mounted only while it is open, so nothing here runs during a drag. */
function TrafficBody() {
  const { data: report, isLoading, isError } = useTrafficReport();
  const ready = useBuilderStore(state => state.buildStatus === 'ready');
  const reviewing = useBuilderStore(state => state.proposalPreview !== null);
  // The save state, not hasUnsavedChanges(): that one serialises the whole build on every store update.
  const unsaved = useBuilderStore(state => state.saveState !== 'saved');
  const storedRules = useBuilderStore(state => state.buildSettings.traffic?.rules);
  const rules = storedRules ?? NO_RULES;
  // A review never touches the live build, and a build that is not loaded is not saved.
  const locked = reviewing || !ready;

  const zones = report?.zones;
  // The rules on the canvas now, not the saved ones, so an edit shows at once.
  const cells = useMemo(
    () => new Map(computeCells(zones ?? [], rules).map(cell => [pairKey(cell.from, cell.to), cell])),
    [zones, rules],
  );
  const ruleByPair = useMemo(
    () => new Map(rules.map(rule => [pairKey(rule.from, rule.to), rule])),
    [rules],
  );
  const orphans = useMemo(() => {
    if (!zones) return [];
    const known = new Set(zones.map(zone => zone.id));
    return rules.filter(rule => !known.has(rule.from) || !known.has(rule.to));
  }, [zones, rules]);

  return (
    <>
      <DialogHeader className="border-b px-4 py-4 sm:px-6">
        <DialogTitle>Traffic between networks</DialogTitle>
        <DialogDescription>
          Networks are separated unless a rule allows traffic; every network reaches the Internet
          unless it is blocked; traffic inside one network is not filtered. Rules are saved with the
          build.
        </DialogDescription>
      </DialogHeader>

      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-4 py-5 sm:px-6">
        {reviewing && (
          <p className="text-sm text-muted-foreground">
            A proposal or a comparison of versions is on the canvas. Close it to change the
            traffic rules.
          </p>
        )}
        {!ready && (
          <p className="text-sm text-muted-foreground">
            The build is not loaded yet. Its networks show once it is.
          </p>
        )}
        {ready && unsaved && (
          <p className="text-sm text-muted-foreground">
            Saving your changes. The checks update when they are saved.
          </p>
        )}
        {ready && isLoading && !report && (
          <p className="text-sm text-muted-foreground">Reading the networks...</p>
        )}
        {ready && isError && !report && (
          <p className="text-sm text-destructive">
            The traffic matrix could not be loaded. Save the build and open it again.
          </p>
        )}
        {report && (
          <>
            <div className="app-table-scroll">
              <table className="app-table [&_:is(td,th)]:whitespace-nowrap">
                <thead>
                  <tr>
                    <th scope="col" className="sticky left-0 z-[1] bg-background pr-4">
                      {/* Rows are where traffic comes from, columns where it goes. */}
                      <span aria-hidden="true">From ↓ to →</span>
                      <span className="sr-only">From, to</span>
                    </th>
                    {report.zones.map(zone => (
                      <th key={zone.id} scope="col">
                        {zone.name}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {report.zones.map(from => (
                    <tr key={from.id}>
                      <th scope="row" className="sticky left-0 z-[1] bg-background pr-4">
                        {from.name}
                      </th>
                      {report.zones.map(to => {
                        const cell = cells.get(pairKey(from.id, to.id));
                        return (
                          <td key={to.id}>
                            {cell ? (
                              <MatrixCell
                                from={from}
                                to={to}
                                cell={cell}
                                rule={ruleByPair.get(pairKey(from.id, to.id))}
                                locked={locked}
                              />
                            ) : (
                              <span className="text-muted-foreground" title="Same network">
                                —
                              </span>
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <IssueList issues={report.issues} />

            {orphans.length > 0 && (
              <div className="space-y-2">
                <p className="text-sm text-muted-foreground">
                  Rules for networks that are no longer in the build:
                </p>
                <ul className="space-y-1.5 text-sm">
                  {orphans.map(rule => (
                    <li key={pairKey(rule.from, rule.to)} className="flex items-center gap-3">
                      <span className="font-mono text-[0.8125rem]">
                        {rule.action} {rule.ports.join(', ')}
                      </span>
                      {rule.comment && <span className="text-muted-foreground">{rule.comment}</span>}
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={locked}
                        onClick={() => removeRule(rule.from, rule.to)}
                      >
                        Remove
                      </Button>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <ZoneList zones={report.zones} />
          </>
        )}
      </div>
    </>
  );
}

/**
 * Which network of the open build may reach which, on which ports. Every
 * edit goes to the builder store, and the autosave saves it; the checks come
 * from the server and follow each saved revision.
 */
export function TrafficPanel() {
  const open = useTrafficPanel(state => state.open);
  const setOpen = useTrafficPanel(state => state.setOpen);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="flex max-h-[88vh] w-[calc(100vw-2rem)] max-w-5xl flex-col gap-0 p-0">
        <TrafficBody />
      </DialogContent>
    </Dialog>
  );
}
