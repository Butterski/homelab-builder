import type { CSSProperties } from 'react';
import {
  BaseEdge,
  EdgeLabelRenderer,
  getBezierPath,
  getSmoothStepPath,
  getStraightPath,
  useInternalNode,
  type EdgeProps,
} from '@xyflow/react';
import { useBuilderStore } from '../store/builder-store';
import { labelTransform, outsideEnds, rackCablePath, rackRouteOf, stepCableBusY, type DrawnPath } from '../lib/cable-path';
import { useCableState, type DrawnCable } from '../lib/cables/canvas-cables';
import { middleOf } from '../lib/cables/drawing';
import { useCableMode } from '../lib/cables/mode';
import { RACK_CABLE_KEY, type RackCable } from '../lib/rack/cables';
import type { DiffStatus } from '../lib/proposal-preview';

const DIFF_COLORS: Record<DiffStatus, string> = {
  added: '#22c55e',
  changed: '#f59e0b',
  removed: '#ef4444',
};

const DIFF_LABELS: Record<DiffStatus, string> = {
  added: 'new',
  changed: 'changed',
  removed: 'removed',
};

type ProposalEdgeData = {
  proposalDiff?: DiffStatus;
  connection_type?: string;
  /** Where this cable comes in the staged reveal of a proposal. */
  revealIndex?: number;
  /** What it needs of the racks its ends are in, handed over once per graph. */
  [RACK_CABLE_KEY]?: RackCable;
};

/** A cable in its lane, without the holes other cables make in it: a new one draws itself in one stroke. */
function lanePath({ whole, points }: DrawnCable): DrawnPath {
  const label = middleOf(points);
  return { path: whole, labelX: label.x, labelY: label.y };
}

/**
 * A cable while a proposal is reviewed, coloured by what the proposal does to
 * it. It follows the same route as a cable of the live canvas, so the review
 * shows cables where they will be.
 */
export function ProposalEdge({
  id,
  source,
  target,
  sourceHandleId,
  targetHandleId,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  data,
}: EdgeProps) {
  const lineStyle = useBuilderStore(s => s.edgePreferences.lineStyle);
  const {
    proposalDiff: status,
    connection_type: connectionType,
    revealIndex = 0,
    [RACK_CABLE_KEY]: racked,
  } = (data ?? {}) as ProposalEdgeData;

  // Inside a rack the cable follows the rack's channels, as on the live canvas.
  const sourceAt = useInternalNode(source)?.internals.positionAbsolute;
  const targetAt = useInternalNode(target)?.internals.positionAbsolute;
  const rackRoute = rackRouteOf(racked, {
    sourceHandle: sourceHandleId,
    targetHandle: targetHandleId,
    sourceX,
    sourceY,
    targetX,
    targetY,
    sourceAt,
    targetAt,
  });
  let outside: DrawnPath | null = null;
  const plain = { source: { x: sourceX, y: sourceY, position: sourcePosition }, target: { x: targetX, y: targetY, position: targetPosition } };
  const ends = rackRoute && !rackRoute.inside ? outsideEnds(rackRoute, plain.source, plain.target) : plain;
  if (!rackRoute?.inside) {
    const params = {
      sourceX: ends.source.x,
      sourceY: ends.source.y,
      sourcePosition: ends.source.position,
      targetX: ends.target.x,
      targetY: ends.target.y,
      targetPosition: ends.target.position,
    };
    const [outsidePath, outsideX, outsideY] =
      lineStyle === 'straight'
        ? getStraightPath(params)
        : lineStyle === 'bezier'
          ? getBezierPath(params)
          : getSmoothStepPath({
              ...params,
              borderRadius: 15,
              centerY: stepCableBusY(params.sourceY, params.sourcePosition, params.targetY, params.targetPosition),
            });
    outside = { path: outsidePath, labelX: outsideX, labelY: outsideY };
  }
  const isDirect = useCableMode() === 'direct';
  const lane = useCableState(state => state.cables.get(id));
  const cable =
    isDirect || !lane || lane.inside
      ? rackCablePath(rackRoute, outside, ends, 'target', racked?.parallel)
      : lanePath(lane);

  const color = status ? DIFF_COLORS[status] : '#71717a';
  const wireless = connectionType === 'wireless';
  const power = connectionType === 'power';
  // A new cable draws itself from port to device. A dotted one cannot (the
  // drawing is done with the dash pattern), so it fades in.
  const drawn = status === 'added' && !wireless;
  const reveal = { '--reveal-index': revealIndex } as CSSProperties;

  return (
    <>
      <BaseEdge
        id={id}
        path={cable.path}
        {...(drawn ? { pathLength: 1 } : {})}
        className={
          drawn ? 'proposal-edge-drawn' : status === 'added' ? 'proposal-edge-faded' : undefined
        }
        style={{
          ...reveal,
          stroke: color,
          strokeWidth: status ? 3 : 2,
          opacity: status === 'removed' ? 0.6 : status ? 1 : 0.55,
          // A power cable stays solid, also when it goes.
          ...(drawn || power
            ? {}
            : {
                strokeDasharray: status === 'removed' ? '6 6' : wireless ? '1 8' : undefined,
                strokeLinecap: wireless ? ('round' as const) : undefined,
              }),
        }}
      />
      {status && (
        <EdgeLabelRenderer>
          <div
            className="proposal-edge-label pointer-events-none absolute rounded border bg-background px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide"
            style={{
              ...reveal,
              transform: labelTransform(cable),
              borderColor: color,
              color,
            }}
          >
            {DIFF_LABELS[status]}
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  );
}
