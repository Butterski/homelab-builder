import { memo, useCallback, useEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { NodeToolbar, Position, useReactFlow, useStore, type NodeProps, type ReactFlowState } from '@xyflow/react';
import { Maximize2 } from 'lucide-react';
import type { HardwareSpec } from '../../../types';
import { cn } from '../../../lib/utils';
import { BrandIcon } from '../../icons/components/brand-icon';
import { useBuilderStore } from '../store/builder-store';
import { useRackView } from '../store/rack-view';
import {
  RACK_HEADER_PX,
  mountTargetAt,
  rackBox,
  rackFaces,
  rackSpecOf,
  unitLabel,
  unitsRect,
  type RackFace,
  type RackItem,
} from '../lib/rack/geometry';
import { itemWant, nearestFreeSlot, rackContents } from '../lib/rack/occupancy';
import type { RackDrop } from '../lib/rack/drop';
import type { RackView } from '../lib/rack/view';
import { RackBackdrop, RackDropArt, RackFigures, RackIcon, RackItemPlate } from './rack-art';
import { FAR_FACE_ZOOM, rackFigures } from './rack-art-data';

// A rack as an elevation drawn to scale: a header with its figures, then each
// face (the front, and the rear beside it when it is shown) with its side
// channels, its rails and unit numbers, and the accessories, depth shadows and
// drop preview on its units. The devices mounted in it are nodes of their own
// (RackPanel), drawn over it. The pictures come from rack-art.tsx, which the
// rack view draws too.

type RackNodeData = {
  label: string;
  details?: HardwareSpec;
  /** The faces drawn (rackFaces of the canvas contract). */
  rackFaces?: RackFace[];
  /** Set by the canvas (rackCanvas): what the card shows of the devices in it. */
  rackView?: RackView;
  /** Set outside the builder: the accessories cannot be picked or moved. */
  fixedItems?: boolean;
};

const selectDraggable = (state: ReactFlowState) => state.nodesDraggable;
const selectFar = (state: ReactFlowState) => state.transform[2] < FAR_FACE_ZOOM;
/** How long the open button stays after the pointer leaves the rack, so it can be reached. */
const HOVER_GRACE_MS = 250;

/** The header's padding and border: the figures have the rest of the card's width. */
const HEADER_INSET_PX = 26;

const RackNode = memo(
  function RackNode({ id, data, selected }: NodeProps) {
    const rack = data as unknown as RackNodeData;
    const spec = rackSpecOf(rack.details);
    const view = rack.rackView;
    const faces = rack.rackFaces ?? view?.faces ?? rackFaces(spec, false);
    const box = rackBox(spec, faces);
    const used = view?.used ?? { front: 0, rear: 0 };
    const showsRear = faces.includes('rear');
    const draggable = useStore(selectDraggable) && !rack.fixedItems;
    // The card reads the store only for itself: its drop preview and its picked accessory.
    const drop = useBuilderStore(state => (state.rackDrop?.rackId === id ? state.rackDrop : null));
    const pickedItem = useBuilderStore(state =>
      state.selectedRackItem?.rackId === id ? state.selectedRackItem.itemId : null,
    );
    const flow = useReactFlow();
    const far = useStore(selectFar);
    // The open button shows while the rack or one of its devices is selected, or the rack is pointed at.
    const selectedNodeId = useBuilderStore(state => state.selectedNodeId ?? null);
    const deviceSelected = useStore(
      useCallback(
        (state: ReactFlowState) => selectedNodeId !== null && state.nodeLookup.get(selectedNodeId)?.parentId === id,
        [selectedNodeId, id],
      ),
    );
    const [hovered, setHovered] = useState(false);
    const leaveTimer = useRef<number | undefined>(undefined);
    useEffect(() => () => window.clearTimeout(leaveTimer.current), []);
    const onPointerEnter = () => {
      window.clearTimeout(leaveTimer.current);
      setHovered(true);
    };
    const onPointerLeave = () => {
      window.clearTimeout(leaveTimer.current);
      leaveTimer.current = window.setTimeout(() => setHovered(false), HOVER_GRACE_MS);
    };

    // An accessory is dragged within its face, snapped to units, to the nearest
    // free ones; a press without a move picks it.
    const onItemPointerDown = (event: ReactPointerEvent, item: RackItem) => {
      if (!draggable || event.button !== 0) return;
      event.stopPropagation();
      const start = { x: event.clientX, y: event.clientY };
      let moved = false;
      let target: number | null = null;
      const store = useBuilderStore.getState;
      const inRack = (clientX: number, clientY: number) => {
        const origin = flow.getInternalNode(id)?.internals.positionAbsolute ?? { x: 0, y: 0 };
        const point = flow.screenToFlowPosition({ x: clientX, y: clientY });
        return { x: point.x - origin.x, y: point.y - origin.y };
      };
      // Held where it was grabbed: it moves only once the pointer has gone half a unit.
      const anchorY = inRack(start.x, start.y).y - unitsRect(spec, faces, item).y;
      const placeAt = (clientX: number, clientY: number) => {
        const hit = mountTargetAt(spec, faces, inRack(clientX, clientY), item.units, false, anchorY);
        if (!hit) return null;
        const devices = store().hardwareNodes.filter(node => node.parent_id === id);
        const blocks = rackContents(spec, devices).blocks;
        const slot = nearestFreeSlot(spec, blocks, itemWant(item), hit.slot, item.id);
        const preview: RackDrop = {
          rackId: id,
          deviceId: null,
          face: item.face,
          half: item.half,
          side: null,
          units: item.units,
          slot: slot ?? hit.slot,
          fits: slot !== null,
          label: slot === null ? `No free ${item.units}U at the ${item.face}` : unitLabel(spec, slot, item.units),
        };
        store().setRackDrop(preview);
        return slot;
      };
      const onMove = (move: PointerEvent) => {
        if (!moved && Math.hypot(move.clientX - start.x, move.clientY - start.y) < 4) return;
        moved = true;
        target = placeAt(move.clientX, move.clientY);
      };
      const onUp = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        store().setRackDrop(null);
        if (!moved) {
          store().selectRackItem(id, item.id);
          return;
        }
        if (target !== null && target !== item.slot) store().updateRackItem(id, item.id, { slot: target });
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
    };

    const figureView = view ?? { used, watts: 0, heatBtu: 0 };
    const all = rackFigures(spec, figureView, showsRear, Infinity);
    const figures = rackFigures(spec, figureView, showsRear, box.width - HEADER_INSET_PX);
    // The rack view edits what the canvas shows; a shared or gallery canvas has none.
    const openView = rack.fixedItems
      ? undefined
      : (event: ReactMouseEvent) => {
          event.stopPropagation();
          useRackView.getState().open(id);
        };

    return (
      <div
        // nopan: a double-click on the rack opens the rack view instead of zooming the canvas.
        className={cn('rack-card', selected && 'is-selected', far && 'is-far', openView && 'nopan')}
        style={{ width: box.width, height: box.height }}
        onDoubleClick={openView}
        onPointerEnter={openView && onPointerEnter}
        onPointerLeave={openView && onPointerLeave}
      >
        {openView && (
          // At the same size at any zoom, above the rack's header.
          <NodeToolbar isVisible={selected || deviceSelected || hovered} position={Position.Top} align="end" offset={6}>
            <button
              type="button"
              className="rack-card-open nodrag nopan"
              aria-label={`Open ${rack.label} in the rack view`}
              title="Open in the rack view"
              onClick={openView}
              onDoubleClick={event => event.stopPropagation()}
              onPointerEnter={onPointerEnter}
              onPointerLeave={onPointerLeave}
            >
              <Maximize2 aria-hidden />
              <span>Rack view</span>
            </button>
          </NodeToolbar>
        )}
        <div className="rack-card-header" style={{ height: RACK_HEADER_PX }}>
          <div className="rack-card-title">
            <BrandIcon icon={rack.details?.icon} className="rack-card-icon" fallback={<RackIcon />} />
            <span className="rack-card-name" title={rack.label}>
              {rack.label}
            </span>
          </div>
          {!far && <RackFigures figures={figures} all={all} />}
        </div>
        <RackBackdrop spec={spec} faces={faces} shadows={view?.shadows} far={far} />
        {spec.items.map(item =>
          faces.includes(item.face) ? (
            <RackItemPlate
              key={item.id}
              spec={spec}
              faces={faces}
              item={item}
              picked={pickedItem === item.id}
              clashing={view?.clashIds.includes(item.id)}
              tabIndex={-1}
              className="nodrag nopan"
              onPointerDown={event => onItemPointerDown(event, item)}
              // Picking an accessory is not a click on the rack: React Flow must not
              // select the rack, or Delete would remove the rack with it.
              onClick={event => event.stopPropagation()}
            />
          ) : null,
        )}
        {drop && <RackDropArt spec={spec} faces={faces} drop={drop} />}
      </div>
    );
  },
  (previous, next) => previous.id === next.id && previous.data === next.data && previous.selected === next.selected,
);

export { RackNode };
