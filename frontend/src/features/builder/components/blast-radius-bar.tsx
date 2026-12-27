import { useEffect } from 'react';
import { X } from 'lucide-react';
import { Button } from '../../../components/ui/button';
import { useBuilderStore } from '../store/builder-store';
import { blastSentence, type BlastResult } from '../lib/resilience/blast-radius';
import { BELOW_HEADER_STYLE } from '../hooks/use-header-bottom';

/** The failure bar of "What if this fails?". */
export function BlastRadiusBar({ result }: { result: BlastResult | null }) {
  const active = useBuilderStore(state => state.blastRadius !== null);
  const hardwareNodes = useBuilderStore(state => state.hardwareNodes);
  const endBlastRadius = useBuilderStore(state => state.endBlastRadius);

  // The failed device was deleted.
  useEffect(() => {
    if (active && !result) endBlastRadius();
  }, [active, result, endBlastRadius]);

  if (!result) return null;
  const names = new Map(hardwareNodes.map(node => [node.id, node.name]));
  const nameOf = (id: string) => names.get(id) ?? id;

  return (
    <div
      className="pointer-events-none absolute inset-x-0 z-20 flex justify-center px-4"
      style={BELOW_HEADER_STYLE}
      data-hide-export="true"
    >
      <div
        role="region"
        aria-label="Failure"
        className="builder-glass-panel pointer-events-auto flex max-w-full items-center gap-3 px-3 py-2 text-sm"
      >
        <span className="min-w-0">{blastSentence(result, nameOf)}</span>
        <Button
          variant="ghost"
          size="icon"
          className="size-7"
          onClick={endBlastRadius}
          title="Close the failure view"
          aria-label="Close the failure view"
        >
          <X className="size-4" aria-hidden="true" />
        </Button>
      </div>
    </div>
  );
}
