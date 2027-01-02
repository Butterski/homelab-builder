import type { EdgeProps } from '@xyflow/react';
import { RACK_CABLE_KEY, type RackCable } from '../lib/rack/cables';
import { useCableMode } from '../lib/cables/mode';
import { DirectEdge } from './direct-edge';
import { LaneEdge } from './lane-edge';

const staysInRack = (racked: RackCable | undefined) =>
  !!racked?.source && !!racked.target && racked.source.rackId === racked.target.rackId;

/** A cable of the canvas, drawn the way the View menu says. */
export function CustomEdge(props: EdgeProps) {
  const mode = useCableMode();
  if (mode === 'direct' || staysInRack(props.data?.[RACK_CABLE_KEY] as RackCable | undefined)) return <DirectEdge {...props} />;
  return <LaneEdge id={props.id} />;
}
