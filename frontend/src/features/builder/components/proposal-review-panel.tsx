import { useEffect, useState, type FormEvent } from 'react';
import { formatDistanceToNow } from 'date-fns';
import { AlertTriangle, Check, CircleAlert, Loader2, X } from 'lucide-react';
import { Button } from '../../../components/ui/button';
import { Input } from '../../../components/ui/input';
import { Textarea } from '../../../components/ui/textarea';
import { TickBox } from '../../../components/ui/tick-box';
import { cn, errorMessage } from '../../../lib/utils';
import { useBuilderStore } from '../store/builder-store';
import {
  dependencyClosure,
  proposalApi,
  type Proposal,
  type ProposalDiff,
  type ProposalOp,
  type ProposalStatus,
} from '../api/proposals';
import { DiffGroups } from './diff-groups';

type ProposalReviewPanelProps = {
  /** Which action is running, if any; disables the buttons. */
  busy: 'apply' | 'reject' | null;
  /** Applies the proposal without the operations in `exclude`. */
  onApply: (exclude?: number[]) => void;
  onReject: (reason: string) => void;
  onClose: () => void;
  /** Asks the assistant to change one operation of its proposal. */
  onRevise?: (label: string, text: string) => void;
};

/** How long the ticks rest before the build without the unticked operations is worked out. */
const SUBSET_DELAY_MS = 300;

const STATUS_TEXT: Record<Exclude<ProposalStatus, 'pending'>, string> = {
  applied: 'This proposal was already applied.',
  rejected: 'This proposal was rejected.',
  superseded: 'A newer proposal replaced this one.',
  conflict: 'This proposal no longer fits the build.',
};

function sourceText(proposal: Proposal): string {
  if (proposal.source === 'chat') return 'In-app assistant';
  if (proposal.source === 'import') {
    return proposal.source_label ? `${proposal.source_label} · import` : 'Import';
  }
  return proposal.source_label ? `${proposal.source_label} · MCP` : 'MCP client';
}

const NO_EXCLUDED: number[] = [];

function OpRow({
  op,
  checked,
  needs,
  disabled,
  onToggle,
  onRevise,
}: {
  op: ProposalOp;
  checked: boolean;
  /** The left-out operation this one cannot do without. */
  needs?: string;
  disabled: boolean;
  onToggle: (on: boolean) => void;
  onRevise?: (text: string) => void;
}) {
  const [revising, setRevising] = useState(false);
  const [text, setText] = useState('');

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!onRevise || !text.trim()) return;
    onRevise(text.trim());
    setText('');
    setRevising(false);
  };

  return (
    <li className="rounded-md px-2 py-1.5" data-testid="proposal-op">
      <div className="flex items-start gap-2">
        <label className="flex min-w-0 flex-1 items-start gap-2 text-sm">
          <TickBox
            className="mt-0.5"
            checked={checked}
            disabled={disabled || needs !== undefined}
            onChange={event => onToggle(event.target.checked)}
          />
          <span className="min-w-0">
            <span className="block break-words">{op.label}</span>
            {needs !== undefined && (
              <span className="block text-xs text-muted-foreground">needs “{needs}”</span>
            )}
          </span>
        </label>
        {onRevise && !revising && (
          <button
            type="button"
            onClick={() => setRevising(true)}
            className="shrink-0 text-xs text-muted-foreground underline underline-offset-2 hover:cursor-pointer hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
          >
            Revise
          </button>
        )}
      </div>
      {revising && (
        <form className="mt-1.5 flex items-center gap-1.5 pl-6" onSubmit={submit}>
          <Input
            autoFocus
            value={text}
            onChange={event => setText(event.target.value)}
            maxLength={500}
            placeholder="What should be different?"
            aria-label={`What to change about ${op.label}`}
            className="h-8 text-xs"
          />
          <Button type="submit" size="sm" disabled={!text.trim()}>
            Send
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => setRevising(false)}>
            Cancel
          </Button>
        </form>
      )}
    </li>
  );
}

/**
 * Side panel listing what a proposal changes. The owner applies or rejects it
 * here; this is the only place an LLM's suggestion becomes part of the build.
 * Operations of a proposal can be left out; the preview and the list then show
 * the build without them.
 */
export function ProposalReviewPanel({ busy, onApply, onReject, onClose, onRevise }: ProposalReviewPanelProps) {
  const preview = useBuilderStore(s => s.proposalPreview);
  const setProposalSubset = useBuilderStore(s => s.setProposalSubset);
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState('');
  // What the server worked out for the operations left out: the list below shows it.
  const [subset, setSubset] = useState<{ proposal: Proposal; key: string; diff: ProposalDiff } | null>(null);
  const [subsetError, setSubsetError] = useState<{ proposal: Proposal; key: string; message: string } | null>(null);

  const reviewed = preview?.proposal;
  const excluded = preview?.excluded ?? NO_EXCLUDED;
  const excludedKey = excluded.join(',');

  // The build without the unticked operations, once the ticks have rested.
  useEffect(() => {
    if (!reviewed || excludedKey === '') return;
    const leftOut = excludedKey.split(',').map(Number);
    let current = true;
    const timer = setTimeout(() => {
      proposalApi.previewSubset(reviewed.build_id, reviewed.id, leftOut).then(
        result => {
          if (!current) return;
          setProposalSubset(reviewed, result, leftOut);
          setSubset({ proposal: reviewed, key: excludedKey, diff: result.diff });
        },
        error => {
          if (!current) return;
          setSubsetError({
            proposal: reviewed,
            key: excludedKey,
            message: errorMessage(error, 'Could not work out the build without these changes.'),
          });
        },
      );
    }, SUBSET_DELAY_MS);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [reviewed, excludedKey, setProposalSubset]);

  if (!preview) return null;
  const { proposal, validationIssues, draft } = preview;
  const shownSubset = excludedKey !== '' && subset?.proposal === proposal && subset.key === excludedKey;
  const diff = shownSubset ? subset.diff : proposal.diff;
  const failure =
    excludedKey !== '' && subsetError?.proposal === proposal && subsetError.key === excludedKey
      ? subsetError.message
      : null;
  const pending = proposal.status === 'pending' && !draft;
  const ops = proposal.op_list ?? [];
  const excludedSet = new Set(excluded);
  const byIndex = new Map(ops.map(op => [op.index, op]));
  // An operation left out because one it needs was left out cannot be ticked on its own.
  const neededBy = (op: ProposalOp | undefined) => op?.depends_on?.find(index => excludedSet.has(index));
  const toggleOp = (op: ProposalOp, on: boolean) => {
    // Ticking one again keeps out only what the owner unticked by hand.
    const chosen = on
      ? excluded.filter(index => index !== op.index && neededBy(byIndex.get(index)) === undefined)
      : [...excluded, op.index];
    setProposalSubset(proposal, null, dependencyClosure(ops, chosen));
  };
  const applyLabel =
    excluded.length > 0 ? `Apply ${ops.length - excluded.length} of ${ops.length} changes` : 'Apply changes';
  const errors = validationIssues.filter(issue => issue.type === 'error');
  const warnings = validationIssues.filter(issue => issue.type === 'warning');

  return (
    <div className="flex h-full min-h-0 flex-col" aria-label="Proposed changes">
      <header className="flex items-start justify-between gap-2 border-b px-4 py-3">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold">Proposed changes</h3>
          <p className="truncate text-xs text-muted-foreground">
            {draft
              ? 'In-app assistant'
              : `${sourceText(proposal)} · ${formatDistanceToNow(new Date(proposal.created_at), { addSuffix: true })}`}
          </p>
        </div>
        <Button
          variant="ghost"
          size="icon"
          className="size-8 shrink-0"
          onClick={onClose}
          aria-label="Close preview"
          title="Close preview (Esc)"
        >
          <X />
        </Button>
      </header>

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-2 py-3">
        {proposal.summary && <p className="px-2 text-sm leading-relaxed">{proposal.summary}</p>}

        {draft && (
          <div className="mx-2 space-y-1 rounded-md border border-dashed px-3 py-2 text-xs" role="status">
            <p className="flex items-center gap-1.5">
              <Loader2 className="size-3.5 shrink-0 animate-spin" aria-hidden="true" />
              The assistant is writing this proposal — {draft.operations}{' '}
              {draft.operations === 1 ? 'change' : 'changes'} so far
            </p>
            {draft.error && <p className="text-destructive">{draft.error}</p>}
          </div>
        )}

        {pending && ops.length >= 2 && (
          <section aria-label="Changes the assistant made">
            <h4 className="mb-1 px-2 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              {proposal.source === 'chat' ? 'Changes the assistant made' : 'Changes in this proposal'}{' '}
              <span className="font-normal">({ops.length})</span>
            </h4>
            <ul className="space-y-0.5">
              {ops.map(op => (
                <OpRow
                  key={op.index}
                  op={op}
                  checked={!excludedSet.has(op.index)}
                  needs={byIndex.get(neededBy(op) ?? -1)?.label}
                  disabled={busy !== null}
                  onToggle={on => toggleOp(op, on)}
                  onRevise={
                    onRevise && proposal.source === 'chat' ? text => onRevise(op.label, text) : undefined
                  }
                />
              ))}
            </ul>
            {failure && (
              <p className="mx-2 mt-1 text-xs text-destructive" role="alert">
                {failure}
              </p>
            )}
          </section>
        )}

        {!pending && !draft && (
          <div className="mx-2 flex items-start gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs">
            <CircleAlert className="mt-0.5 size-4 shrink-0 text-amber-500" aria-hidden="true" />
            <span>
              {STATUS_TEXT[proposal.status as Exclude<ProposalStatus, 'pending'>]}
              {proposal.status_reason && (
                <span className="mt-1 block text-muted-foreground">{proposal.status_reason}</span>
              )}
            </span>
          </div>
        )}

        {(errors.length > 0 || warnings.length > 0) && (
          <section className="mx-2 space-y-1 rounded-md border px-3 py-2 text-xs">
            <h4 className="flex items-center gap-1.5 font-semibold">
              <AlertTriangle
                className={cn('size-3.5', errors.length ? 'text-red-500' : 'text-amber-500')}
                aria-hidden="true"
              />
              Network check after applying
            </h4>
            {[...errors, ...warnings].map((issue, index) => (
              <p
                key={`${issue.node_id}-${index}`}
                className={issue.type === 'error' ? 'text-red-500' : 'text-muted-foreground'}
              >
                {issue.message}
              </p>
            ))}
          </section>
        )}

        <DiffGroups diff={diff} />
      </div>

      <footer className="space-y-2 border-t px-4 py-3">
        {pending && rejecting && (
          <div className="space-y-2">
            <label htmlFor="proposal-reject-reason" className="text-xs text-muted-foreground">
              Tell the assistant what to do differently (optional)
            </label>
            <Textarea
              id="proposal-reject-reason"
              value={reason}
              onChange={event => setReason(event.target.value)}
              maxLength={500}
              rows={3}
              autoFocus
              placeholder="e.g. Use the mini PC instead of adding a new server"
            />
            <div className="flex gap-2">
              <Button
                variant="destructive"
                size="sm"
                className="flex-1"
                disabled={busy !== null}
                onClick={() => onReject(reason)}
              >
                {busy === 'reject' ? <Loader2 className="animate-spin" /> : <X />}
                Reject proposal
              </Button>
              <Button variant="ghost" size="sm" disabled={busy !== null} onClick={() => setRejecting(false)}>
                Back
              </Button>
            </div>
          </div>
        )}
        {pending && !rejecting && (
          <div className="flex gap-2">
            <Button
              className="flex-1"
              disabled={busy !== null || (ops.length > 0 && excluded.length >= ops.length)}
              onClick={() => onApply(excluded.length > 0 ? excluded : undefined)}
            >
              {busy === 'apply' ? <Loader2 className="animate-spin" /> : <Check />}
              {applyLabel}
            </Button>
            <Button variant="outline" disabled={busy !== null} onClick={() => setRejecting(true)}>
              Reject
            </Button>
          </div>
        )}
        {!pending && (
          <Button variant="outline" className="w-full" onClick={onClose}>
            Close
          </Button>
        )}
        {pending && (
          <p className="text-[11px] leading-snug text-muted-foreground">
            Applying saves these changes to your project. Ctrl+Z undoes them in one step.
          </p>
        )}
      </footer>
    </div>
  );
}
