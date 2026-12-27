import { useEffect } from 'react';
import { X } from 'lucide-react';
import { Button } from '../../../components/ui/button';
import type { HardwareNode } from '../../../types';
import { useBuilderStore } from '../store/builder-store';
import type { BlastResult } from '../lib/resilience/blast-radius';
import { useBarPlacement } from '../hooks/use-header-bottom';

/** "A", "A and B", "A, B and C". */
function joinNames(names: string[]): string {
  return names.length < 2 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/**
 * "If Core switch fails: 1 device stops, 4 lose the network, 2 guests stop.
 * Rack UPS runs on battery." Counts of zero are left out.
 */
function blastSentence(result: BlastResult, nodes: readonly HardwareNode[]): string {
  const nameOf = (id: string) => nodes.find(node => node.id === id)?.name ?? 'A device';
  const stopped = result.down.size - 1;
  const parts = [
    stopped > 0 && `${stopped} ${stopped === 1 ? 'device stops' : 'devices stop'}`,
    result.cutOff.size > 0 && `${result.cutOff.size} ${result.cutOff.size === 1 ? 'loses' : 'lose'} the network`,
    result.noInternet.size > 0 &&
      `${result.noInternet.size} ${result.noInternet.size === 1 ? 'loses' : 'lose'} the Internet`,
    result.guestsDown.length > 0 &&
      `${result.guestsDown.length} ${result.guestsDown.length === 1 ? 'guest stops' : 'guests stop'}`,
  ].filter(Boolean);
  let sentence = `If ${nameOf(result.failedId)} fails: ${parts.length ? parts.join(', ') : 'nothing else stops'}.`;
  if (result.dnsLost) sentence += ' Names stop resolving.';
  if (result.onBattery.size) {
    const ups = [...result.onBattery].map(nameOf);
    sentence += ` ${joinNames(ups)} ${ups.length === 1 ? 'runs' : 'run'} on battery.`;
  }
  return sentence;
}

/** The failure bar of "What if this fails?". */
export function BlastRadiusBar({ result }: { result: BlastResult | null }) {
  const active = useBuilderStore(state => state.blastRadius !== null);
  const hardwareNodes = useBuilderStore(state => state.hardwareNodes);
  const endBlastRadius = useBuilderStore(state => state.endBlastRadius);
  const { ref, style } = useBarPlacement();

  // The failed device was deleted.
  useEffect(() => {
    if (active && !result) endBlastRadius();
  }, [active, result, endBlastRadius]);

  if (!result) return null;

  return (
    <div
      ref={ref}
      className="pointer-events-none absolute z-20 flex justify-center px-4"
      style={style}
      data-hide-export="true"
    >
      <div
        role="region"
        aria-label="Failure"
        className="builder-glass-panel pointer-events-auto flex max-w-full items-center gap-3 px-3 py-2 text-sm"
      >
        <span className="min-w-0">{blastSentence(result, hardwareNodes)}</span>
        <Button
          variant="ghost"
          size="icon"
          className="ml-auto size-7 shrink-0"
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
