import { TickBox } from '@/components/ui/tick-box';
import { useBuilderStore } from '@/features/builder/store/builder-store';
import { nodeHoldsData } from '../lib/holds-data';

/**
 * Whether a device holds data that needs a backup. Shows the effective value
 * (a NAS does unless told otherwise); a change writes an explicit boolean.
 */
export function HoldsDataField({ nodeId }: { nodeId: string }) {
  const node = useBuilderStore(state => state.hardwareNodes.find(n => n.id === nodeId));
  const locked = useBuilderStore(
    state => state.proposalPreview !== null || state.buildStatus !== 'ready',
  );
  if (!node) return null;
  return (
    <label className="flex items-center gap-2 text-sm">
      <TickBox
        checked={nodeHoldsData(node.type, node.details)}
        disabled={locked}
        onChange={event => {
          const state = useBuilderStore.getState();
          if (state.proposalPreview || state.buildStatus !== 'ready') return;
          const current = state.hardwareNodes.find(n => n.id === nodeId);
          if (!current) return;
          state.updateHardware(nodeId, {
            details: { ...current.details, holds_data: event.target.checked },
          });
        }}
      />
      Holds data that needs a backup
    </label>
  );
}
