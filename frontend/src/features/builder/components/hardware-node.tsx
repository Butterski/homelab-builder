import { memo } from 'react';
import type { NodeProps } from '@xyflow/react';
import { useBuilderStore } from '../store/builder-store';
import { ClassicCard } from './classic-card';
import { PanelCard } from './panel-card';
import { RackPanel } from './rack-panel';

/** A device on its own on the canvas, as Settings says. */
function DeviceCard(props: NodeProps) {
  const style = useBuilderStore(state => state.edgePreferences.cards);
  return style === 'classic' ? <ClassicCard {...props} /> : <PanelCard {...props} />;
}

/**
 * A device on the canvas: its card, or its front panel while it is mounted in
 * a rack. A classic rack is a column of classic cards, each capped to its
 * units. Each is a component of its own, so the hooks of either run in order.
 */
export const HardwareNode = memo(
  (props: NodeProps) => {
    if (typeof props.data.classicUnits === 'number') return <ClassicCard {...props} />;
    return props.parentId ? <RackPanel {...props} /> : <DeviceCard {...props} />;
  },
  (previous, next) =>
    previous.id === next.id &&
    previous.data === next.data &&
    previous.selected === next.selected &&
    previous.parentId === next.parentId,
);

HardwareNode.displayName = 'HardwareNode';
