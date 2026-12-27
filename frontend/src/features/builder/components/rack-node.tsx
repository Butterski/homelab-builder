import { memo, useMemo } from 'react';
import { type NodeProps } from '@xyflow/react';
import type { HardwareSpec } from '../../../types';
import { RACK_U_HEIGHT_PX, RACK_WIDTH_PX, RACK_RAIL_WIDTH, rackHeightPx } from './rack-node-constants';
import { BrandIcon } from '../../icons/components/brand-icon';

type RackNodeData = {
  label: string;
  type: 'rack';
  id: string;
  details?: HardwareSpec;
  /** Set by the canvas from the devices mounted in the rack (rackFills). */
  usedU?: number;
  heatBtu?: number;
};

// ─── Main RackNode component ────────────────────────────────────────────────

const RackNode = memo(({ data, selected }: NodeProps) => {
  const nodeData = data as unknown as RackNodeData;
  const rackSize = nodeData.details?.rack_size || 24;
  const usedU = nodeData.usedU ?? 0;
  const heatBtu = nodeData.heatBtu ?? 0;

  const totalHeight = rackHeightPx(rackSize);

  // Generate U-slot markers
  const uSlots = useMemo(() => {
    const slots = [];
    for (let u = 1; u <= rackSize; u++) {
      slots.push(u);
    }
    return slots;
  }, [rackSize]);

  const capacityPct = rackSize > 0 ? Math.round((usedU / rackSize) * 100) : 0;
  const isNearFull = capacityPct > 80;

  return (
    <div
      className="rack-node-container"
      style={{
        width: RACK_WIDTH_PX,
        height: totalHeight,
        borderColor: selected ? '#8b5cf6' : undefined,
      }}
    >
      {/* The header keeps to its left third: the cables into the devices below come
          down through it at their ports (the uplink at half the width, power further
          right) and would cross text there. */}
      <div className="rack-node-header">
        <div className="rack-node-header-title">
          <BrandIcon
            icon={nodeData.details?.icon}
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
            <span className="rack-node-name" title={nodeData.label}>
              {nodeData.label}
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
      </div>

      {/* Rack Body with U-slot grid */}
      <div className="rack-node-body" style={{ height: rackSize * RACK_U_HEIGHT_PX }}>
        {/* Left rail with U numbers */}
        <div className="rack-node-rail" style={{ width: RACK_RAIL_WIDTH }}>
          {uSlots.map(u => (
            <div
              key={u}
              className="rack-node-u-label"
              style={{ height: RACK_U_HEIGHT_PX }}
            >
              {u}
            </div>
          ))}
        </div>

        {/* Main slot area - children are rendered here by React Flow */}
        <div className="rack-node-slots">
          {uSlots.map(u => (
            <div
              key={u}
              className={`rack-node-slot ${u % 2 === 0 ? 'rack-node-slot-even' : ''}`}
              style={{ height: RACK_U_HEIGHT_PX }}
            />
          ))}
        </div>
      </div>
    </div>
  );
});

RackNode.displayName = 'RackNode';

export { RackNode };
