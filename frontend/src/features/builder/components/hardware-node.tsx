import { memo } from 'react';
import type { NodeProps } from '@xyflow/react';
import { useBuilderStore } from '../store/builder-store';
import { ClassicCard } from './classic-card';
import { PanelCard } from './panel-card';
import { RackPanel } from './rack-panel';

/**
 * A device on the canvas: its front panel, as a card of its own or mounted in
 * a rack, or the classic card. A classic rack is a column of classic cards,
 * each capped to its units. Each is a component of its own, so the hooks of
 * either run in order.
 */
export const HardwareNode = memo(
  (props: NodeProps) => {
    const style = useBuilderStore(state => state.edgePreferences.cards);
    const inClassicRack = typeof props.data.classicUnits === 'number';
    if (props.parentId && !inClassicRack) return <RackPanel {...props} />;
    return style === 'classic' || inClassicRack ? <ClassicCard {...props} /> : <PanelCard {...props} />;
  },
  (previous, next) =>
    previous.id === next.id &&
    previous.data === next.data &&
    previous.selected === next.selected &&
    previous.parentId === next.parentId,
);

HardwareNode.displayName = 'HardwareNode';
