import { memo } from 'react';
import { useStore, type NodeProps, type ReactFlowState } from '@xyflow/react';
import type { HardwareSpec } from '../../../types';
import { BrandIcon } from '../../icons/components/brand-icon';
import { CLASSIC_RAIL_PX, CLASSIC_UNIT_PX, classicRackBox, isClassicRack, rackSizeOf } from '../lib/rack/geometry';
import { switchToNewView } from '../lib/rack/switch-view';
import type { RackView } from '../lib/rack/view';
import { RackNode } from './rack-node';

// A classic rack: a rack made before the elevation, drawn and edited as it was
// then (a column of full device cards, 90 px per unit, numbered from the top),
// until its owner switches it to the new view. Its cards are nodes of their
// own, kept inside it by React Flow.

type ClassicRackData = {
  label: string;
  id: string;
  details?: HardwareSpec;
  /** Set by the canvas (rackCanvas): the units of its cards added up, and their heat. */
  rackView?: RackView;
  /** Set outside the builder: nothing is switched there. */
  fixedItems?: boolean;
};

const selectEditable = (state: ReactFlowState) => state.nodesDraggable;

const ClassicRackNode = memo(
  function ClassicRackNode({ id, data, selected }: NodeProps) {
    const rack = data as unknown as ClassicRackData;
    const editable = useStore(selectEditable) && !rack.fixedItems;
    const rackSize = rackSizeOf(rack.details);
    const usedU = rack.rackView?.used.front ?? 0;
    const heatBtu = rack.rackView?.heatBtu ?? 0;
    const capacityPct = rackSize > 0 ? Math.round((usedU / rackSize) * 100) : 0;
    const isNearFull = capacityPct > 80;
    const rows = Array.from({ length: rackSize }, (_, index) => index + 1);

    return (
      <div className="rack-node-container" style={{ ...classicRackBox(rackSize), borderColor: selected ? '#8b5cf6' : undefined }}>
        {/* The header keeps to its left third: the cables into the devices below come
            down through it at their ports (the uplink at half the width, power further
            right) and would cross text there. The switch sits at its right end. */}
        <div className="rack-node-header">
          <div className="rack-node-header-title">
            <BrandIcon
              icon={rack.details?.icon}
              className="rack-node-icon"
              fallback={
                <svg className="rack-node-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <rect x="2" y="2" width="20" height="20" rx="2" />
                  <line x1="2" y1="8" x2="22" y2="8" />
                  <line x1="2" y1="14" x2="22" y2="14" />
                  <circle cx="18" cy="5" r="1" />
                  <circle cx="18" cy="11" r="1" />
                  <circle cx="18" cy="17" r="1" />
                </svg>
              }
            />
            <div className="min-w-0">
              <span className="rack-node-name" title={rack.label}>
                {rack.label}
              </span>
              <span className="rack-node-meta">
                <span
                  className={`rack-node-figure ${isNearFull ? 'rack-node-capacity-warn' : ''}`}
                  title={`${usedU} of ${rackSize} units in use`}
                >
                  {usedU}/{rackSize}U
                </span>
                ,{' '}
                <span className="rack-node-figure" title="Heat of the devices in this rack">
                  {heatBtu} BTU/h
                </span>
              </span>
            </div>
          </div>
          {editable && (
            <button
              type="button"
              className="rack-node-switch nodrag nopan"
              title="Switch this rack to the new rack view: drawn to scale, with front and rear"
              onClick={event => {
                event.stopPropagation();
                switchToNewView(id);
              }}
            >
              Switch to the new view
            </button>
          )}
        </div>

        <div className="rack-node-body" style={{ height: rackSize * CLASSIC_UNIT_PX }}>
          <div className="rack-node-rail" style={{ width: CLASSIC_RAIL_PX }}>
            {rows.map(u => (
              <div key={u} className="rack-node-u-label" style={{ height: CLASSIC_UNIT_PX }}>
                {u}
              </div>
            ))}
          </div>
          {/* The cards are drawn here by React Flow. */}
          <div className="rack-node-slots">
            {rows.map(u => (
              <div
                key={u}
                className={`rack-node-slot ${u % 2 === 0 ? 'rack-node-slot-even' : ''}`}
                style={{ height: CLASSIC_UNIT_PX }}
              />
            ))}
          </div>
        </div>
      </div>
    );
  },
  (previous, next) => previous.id === next.id && previous.data === next.data && previous.selected === next.selected,
);

/** A rack on a canvas: the classic card while it has rack_style 'classic', else the elevation. */
const RackCardNode = memo(
  (props: NodeProps) =>
    isClassicRack(props.data.details) ? <ClassicRackNode {...props} /> : <RackNode {...props} />,
  (previous, next) => previous.id === next.id && previous.data === next.data && previous.selected === next.selected,
);
RackCardNode.displayName = 'RackCardNode';

export { ClassicRackNode, RackCardNode };
