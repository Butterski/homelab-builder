import { memo, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react';
import { useReactFlow, useStore, type NodeProps, type ReactFlowState } from '@xyflow/react';
import type { HardwareSpec } from '../../../types';
import { cn } from '../../../lib/utils';
import { BrandIcon } from '../../icons/components/brand-icon';
import { useBuilderStore } from '../store/builder-store';
import {
  RACK_BODY_TOP,
  RACK_DUCT_PX,
  RACK_HEADER_PX,
  RACK_ITEM_KINDS,
  RACK_RAIL_PX,
  RACK_TRAY_PX,
  RACK_UNIT_PX,
  RACK_EQUIPMENT_PX,
  elevationWidth,
  faceLeft,
  mountTargetAt,
  rackBox,
  rackFaces,
  rackSpecOf,
  stripRect,
  unitLabel,
  unitNumber,
  unitsRect,
  type RackFace,
  type RackItem,
  type RackSpec,
} from '../lib/rack/geometry';
import { nearestFreeSlot, rackContents } from '../lib/rack/occupancy';
import type { RackDrop } from '../lib/rack/drop';
import type { RackView } from '../lib/rack/view';

// A rack as an elevation drawn to scale: a header with its figures, then each
// face (the front, and the rear beside it when it is shown) with its side
// channels, its rails and unit numbers, and the accessories, depth shadows and
// drop preview on its units. The devices mounted in it are nodes of their own
// (RackPanel), drawn over it.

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

const FACE_NAMES: Record<RackFace, string> = { front: 'Front', rear: 'Rear' };

const selectDraggable = (state: ReactFlowState) => state.nodesDraggable;

function RackIcon() {
  return (
    <svg className="rack-card-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <rect x="3" y="2" width="18" height="20" rx="2" />
      <path d="M3 8h18M3 14h18M7 5h.01M7 11h.01M7 17h.01" />
    </svg>
  );
}

/** One face: side channels, rails with holes and unit numbers, and the hairlines of its unit rows. */
const Elevation = memo(function Elevation({ spec, faces, face }: { spec: RackSpec; faces: RackFace[]; face: RackFace }) {
  const height = spec.size * RACK_UNIT_PX;
  const equipment = RACK_EQUIPMENT_PX[spec.width];
  const labels = [];
  for (let slot = 0; slot < spec.size; slot++) {
    labels.push(
      <span key={slot} className="rack-card-unit" style={{ top: slot * RACK_UNIT_PX }}>
        {unitNumber(spec, slot)}
      </span>,
    );
  }
  return (
    <div
      className="rack-card-face"
      data-face={face}
      style={{ left: faceLeft(spec, faces, face), top: RACK_BODY_TOP, width: elevationWidth(spec.width), height }}
    >
      <span className="rack-card-duct" style={{ left: 0, width: RACK_DUCT_PX }} />
      <span className="rack-card-rail rack-card-rail-left" style={{ left: RACK_DUCT_PX, width: RACK_RAIL_PX }}>
        {labels}
      </span>
      <span className="rack-card-rows" style={{ left: RACK_DUCT_PX + RACK_RAIL_PX, width: equipment }} />
      <span className="rack-card-rail rack-card-rail-right" style={{ left: RACK_DUCT_PX + RACK_RAIL_PX + equipment, width: RACK_RAIL_PX }} />
      <span className="rack-card-duct" style={{ right: 0, width: RACK_DUCT_PX }} />
    </div>
  );
});

/** The ports of a patch panel: one row, or two when more than 24 sit in one unit. */
function Keystones({ ports, units }: { ports: number; units: number }) {
  const rows = units === 1 && ports > 24 ? 2 : 1;
  const perRow = Math.ceil(ports / rows);
  return (
    <span className="rack-item-keystones" style={{ '--keystones': perRow } as CSSProperties}>
      {Array.from({ length: rows }, (_, row) => (
        <span key={row} className="rack-item-keystone-row" style={{ width: `calc(var(--keystone-pitch) * ${row === rows - 1 ? ports - perRow * row : perRow})` }} />
      ))}
    </span>
  );
}

function Accessory({ item }: { item: RackItem }) {
  const custom = item.label !== RACK_ITEM_KINDS[item.kind].label;
  switch (item.kind) {
    case 'patch_panel':
      return (
        <>
          <span className="rack-item-label">{item.label}</span>
          <Keystones ports={item.ports} units={item.units} />
        </>
      );
    case 'blank':
      return (
        <>
          <span className="rack-item-vents" />
          {custom && <span className="rack-item-label">{item.label}</span>}
        </>
      );
    case 'shelf':
      return (
        <>
          <span className="rack-item-label">{item.label}</span>
          <span className="rack-item-ledge" />
        </>
      );
    case 'cable_manager':
      return (
        <>
          <span className="rack-item-rings" />
          {custom && <span className="rack-item-label">{item.label}</span>}
        </>
      );
    case 'brush':
      return (
        <>
          <span className="rack-item-bristles" />
          {custom && <span className="rack-item-label">{item.label}</span>}
        </>
      );
  }
}

const RackNode = memo(
  function RackNode({ id, data, selected }: NodeProps) {
    const rack = data as unknown as RackNodeData;
    const spec = rackSpecOf(rack.details);
    const view = rack.rackView;
    const faces = rack.rackFaces ?? view?.faces ?? rackFaces(spec, false);
    const box = rackBox(spec, faces);
    const used = view?.used ?? { front: 0, rear: 0 };
    const showsRear = faces.includes('rear');
    const nearlyFull = used.front / spec.size > 0.8;
    const draggable = useStore(selectDraggable) && !rack.fixedItems;
    // The card reads the store only for itself: its drop preview and its picked accessory.
    const drop = useBuilderStore(state => (state.rackDrop?.rackId === id ? state.rackDrop : null));
    const pickedItem = useBuilderStore(state =>
      state.selectedRackItem?.rackId === id ? state.selectedRackItem.itemId : null,
    );
    const flow = useReactFlow();

    // An accessory is dragged within its face, snapped to units, to the nearest
    // free ones; a press without a move picks it.
    const onItemPointerDown = (event: ReactPointerEvent, item: RackItem) => {
      if (!draggable || event.button !== 0) return;
      event.stopPropagation();
      const start = { x: event.clientX, y: event.clientY };
      let moved = false;
      let target: number | null = null;
      const store = useBuilderStore.getState;
      const placeAt = (clientX: number, clientY: number) => {
        const origin = flow.getInternalNode(id)?.internals.positionAbsolute ?? { x: 0, y: 0 };
        const point = flow.screenToFlowPosition({ x: clientX, y: clientY });
        const hit = mountTargetAt(spec, faces, { x: point.x - origin.x, y: point.y - origin.y }, item.units, false);
        if (!hit) return null;
        const devices = store().hardwareNodes.filter(node => node.parent_id === id);
        const blocks = rackContents(spec, devices).blocks;
        const want = { units: item.units, face: item.face, half: item.half, depth: 'half' as const };
        const slot = nearestFreeSlot(spec, blocks, want, hit.slot, item.id);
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

    const watts = view?.watts ?? 0;
    const heat = view?.heatBtu ?? 0;

    return (
      <div className={cn('rack-card', selected && 'is-selected')} style={{ width: box.width, height: box.height }}>
        <div className="rack-card-header" style={{ height: RACK_HEADER_PX }}>
          <div className="rack-card-title">
            <BrandIcon icon={rack.details?.icon} className="rack-card-icon" fallback={<RackIcon />} />
            <span className="rack-card-name" title={rack.label}>
              {rack.label}
            </span>
          </div>
          <div className="rack-card-figures">
            {spec.width}" · {spec.size}U · <span className={cn(nearlyFull && 'is-warn')}>{used.front} used</span> ·{' '}
            {spec.size - used.front} free · {watts.toLocaleString('en-US')} W · {heat.toLocaleString('en-US')} BTU/h
            {showsRear && ` · rear ${used.rear} used`}
          </div>
        </div>
        {showsRear &&
          faces.map(face => (
            <span
              key={face}
              className="rack-card-face-name"
              // At the top of the tray: cables run along its lower part.
              style={{ left: faceLeft(spec, faces, face) + RACK_DUCT_PX + RACK_RAIL_PX, top: RACK_HEADER_PX + 1 }}
            >
              {FACE_NAMES[face]}
            </span>
          ))}
        {faces.map(face => (
          <Elevation key={face} spec={spec} faces={faces} face={face} />
        ))}
        {view?.shadows.map(shadow => {
          const rect = unitsRect(spec, faces, shadow);
          return (
            <span
              key={`shadow-${shadow.id}`}
              className="rack-shadow"
              style={{ left: rect.x, top: rect.y, width: rect.width, height: rect.height }}
              title={`${shadow.name} fills the depth of the rack`}
            >
              <span className="rack-item-label">{shadow.name}</span>
            </span>
          );
        })}
        {spec.items.map(item => {
          if (!faces.includes(item.face)) return null;
          const rect = unitsRect(spec, faces, item);
          return (
            <div
              key={item.id}
              role="button"
              tabIndex={-1}
              aria-label={item.label}
              title={item.label}
              data-kind={item.kind}
              className={cn(
                'rack-item nodrag nopan',
                `rack-item-${item.kind}`,
                pickedItem === item.id && 'is-picked',
                view?.clashIds.includes(item.id) && 'is-clashing',
              )}
              style={{ left: rect.x, top: rect.y, width: rect.width, height: rect.height }}
              onPointerDown={event => onItemPointerDown(event, item)}
              // Picking an accessory is not a click on the rack: React Flow must not
              // select the rack, or Delete would remove the rack with it.
              onClick={event => event.stopPropagation()}
            >
              <Accessory item={item} />
            </div>
          );
        })}
        {drop && !drop.fits && (
          // Under a panel the preview is hidden: the tray says it too.
          <span
            className="rack-card-refusal"
            style={{
              left: faceLeft(spec, faces, drop.face) + RACK_DUCT_PX + RACK_RAIL_PX,
              width: RACK_EQUIPMENT_PX[spec.width],
              top: RACK_HEADER_PX,
              height: RACK_TRAY_PX,
            }}
          >
            {drop.label}
          </span>
        )}
        {drop && (() => {
          const rect = drop.side
            ? stripRect(spec, faces, { slot: drop.slot, units: drop.units, face: drop.face, side: drop.side })
            : unitsRect(spec, faces, drop);
          return (
            <span
              className={cn('rack-drop', drop.side && `is-strip is-strip-${drop.side}`, !drop.fits && 'is-refused')}
              style={{ left: rect.x, top: rect.y, width: rect.width, height: rect.height }}
              role="status"
            >
              <span className="rack-drop-label">{drop.label}</span>
            </span>
          );
        })()}
      </div>
    );
  },
  (previous, next) => previous.id === next.id && previous.data === next.data && previous.selected === next.selected,
);

export { RackNode };
