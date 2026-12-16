import { useState } from 'react';
import { ChevronLeft, ChevronRight, History, ListChecks, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useBuilderStore } from '@/features/builder/store/builder-store';

/**
 * The bar under the canvas while two versions are compared. The canvas shows
 * the newer one with what changed since the older one; nothing can be edited
 * until the comparison is closed (Escape closes it too, in the builder).
 */
export function VersionCompareBar({ onShowDetails }: { onShowDetails: () => void }) {
  const preview = useBuilderStore(state => state.proposalPreview);
  if (!preview?.comparison) return null;
  // Keyed by the comparison: another one starts from the overview again.
  return (
    <CompareBar
      key={preview.proposal.id}
      from={preview.comparison.from.label}
      to={preview.comparison.to.label}
      total={preview.proposal.diff.counts.total}
      changed={preview.changedNodeIds}
      onShowDetails={onShowDetails}
    />
  );
}

function CompareBar({
  from,
  to,
  total,
  changed,
  onShowDetails,
}: {
  from: string;
  to: string;
  total: number;
  changed: string[];
  onShowDetails: () => void;
}) {
  const focusProposalNodes = useBuilderStore(state => state.focusProposalNodes);
  const endProposalPreview = useBuilderStore(state => state.endProposalPreview);
  // Which change the canvas is looking at; -1 while it shows all of them.
  const [position, setPosition] = useState(-1);

  const step = (delta: number) => {
    const next =
      position < 0 && delta < 0 ? changed.length - 1 : (position + delta + changed.length) % changed.length;
    setPosition(next);
    focusProposalNodes([changed[next]]);
  };

  return (
    <div
      className="pointer-events-none absolute inset-x-0 bottom-4 z-20 flex justify-center px-4"
      data-hide-export="true"
    >
      <div
        role="region"
        aria-label="Version comparison"
        className="proposal-review-bar builder-glass-panel pointer-events-auto flex max-w-full flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2"
      >
        <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary/15 text-primary">
          <History className="size-4" aria-hidden="true" />
        </span>
        <div className="min-w-0 max-w-80">
          <p className="truncate text-sm font-medium">
            Comparing “{from}” → “{to}” · {total} {total === 1 ? 'change' : 'changes'}
          </p>
          <p className="truncate text-xs text-muted-foreground">
            Read-only. Nothing changes until you restore a version.
          </p>
        </div>

        {changed.length > 1 && (
          <div className="flex items-center gap-0.5" role="group" aria-label="Step through the changes">
            <Button
              variant="ghost"
              size="icon"
              className="size-8"
              onClick={() => step(-1)}
              aria-label="Previous change"
              title="Previous change"
            >
              <ChevronLeft />
            </Button>
            <span className="min-w-12 text-center text-xs tabular-nums text-muted-foreground">
              {position < 0 ? `${changed.length} places` : `${position + 1} of ${changed.length}`}
            </span>
            <Button
              variant="ghost"
              size="icon"
              className="size-8"
              onClick={() => step(1)}
              aria-label="Next change"
              title="Next change"
            >
              <ChevronRight />
            </Button>
          </div>
        )}

        <Button variant="ghost" size="sm" onClick={onShowDetails} title="List every change">
          <ListChecks aria-hidden="true" />
          Details
        </Button>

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
      </div>
    </div>
  );
}
