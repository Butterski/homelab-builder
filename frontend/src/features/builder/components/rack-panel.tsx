import { memo, useEffect } from 'react';
import { Handle, Position, type NodeProps } from '@xyflow/react';
import type { HardwareComponent, HardwareSpec, HardwareType, VirtualMachine } from '../../../types';
import { cn } from '../../../lib/utils';
import { useBatchedNodeInternals } from '../lib/node-internals';
import type { HandleSide, PanelHandle, RackWidth } from '../lib/rack/geometry';
import { DeviceFace } from './rack-art';
import { panelGeometry, panelHandleTitle, panelStatus } from './rack-art-data';

// A device mounted in a rack, drawn as its front panel: exactly the size of its
// units (mountRect), with rack ears in its type's colour, its inputs on the
// ears and its outputs along the bottom edge (panelHandles). A PDU mounted at
// the side is a vertical strip in its channel. The picture is DeviceFace
// (rack-art.tsx), which the rack view draws too; this node adds React Flow's
// handles over the ports and inlets it draws.

export type RackPanelData = {
  label: string;
  type: HardwareType;
  ip?: string;
  vms?: VirtualMachine[];
  internal_components?: HardwareComponent[];
  details?: HardwareSpec;
  /** Set by the canvas: simple mode draws no power handles. */
  simpleMode?: boolean;
  /** Set by the canvas (rackCanvas): the width of the rack the device is in. */
  rackWidth?: RackWidth;
  /** Set by the canvas: it takes the same units as something else. */
  clash?: boolean;
  /** Set by the canvas (cabledHandles): its handles with a cable, joined by commas. */
  cabled?: string;
  /** Set by the canvas: its worst validation issue. */
  issue?: 'error' | 'warning';
};

const SIDES: Record<HandleSide, Position> = {
  top: Position.Top,
  bottom: Position.Bottom,
  left: Position.Left,
  right: Position.Right,
};

/** A handle is the hit area over the port or inlet the face draws: as wide as the room to the next one allows. */
function PanelHandles({ handles, lit }: { handles: PanelHandle[]; lit: ReadonlySet<string> }) {
  return handles.map((handle, i) => {
    // Handles of one side are evenly spread: the gap to a neighbour on the same side is the room of each.
    const next = handles[i + 1];
    const previous = handles[i - 1];
    const neighbour = next?.side === handle.side ? next : previous?.side === handle.side ? previous : undefined;
    const along = handle.side === 'top' || handle.side === 'bottom';
    const room = neighbour ? Math.abs(along ? neighbour.x - handle.x : neighbour.y - handle.y) : 14;
    const span = Math.max(6, Math.min(14, Math.floor(room) - 1));
    return (
      <Handle
        key={handle.id}
        id={handle.id}
        type={handle.kind === 'network-out' || handle.kind === 'power-out' ? 'source' : 'target'}
        position={SIDES[handle.side]}
        title={panelHandleTitle(handle)}
        className={cn(
          'rack-panel-handle',
          handle.kind.startsWith('power') && 'rack-panel-handle-power',
          lit.has(handle.id) && 'is-cabled',
        )}
        style={{ left: handle.x, top: handle.y, width: along ? span : 14, height: along ? 14 : span }}
      />
    );
  });
}

const RackPanel = memo(
  function RackPanel({ id, data, selected }: NodeProps) {
    const panel = data as unknown as RackPanelData;
    const geometry = panelGeometry(panel.type, panel.details, panel.rackWidth ?? 19, panel.simpleMode);
    const handleKey = geometry.handles.map(handle => `${handle.id}@${handle.x},${handle.y}`).join();
    const lit = new Set(panel.cabled ? panel.cabled.split(',') : []);

    // Handles moved (another height, width or rack): React Flow measures them again.
    const updateNodeInternals = useBatchedNodeInternals();
    useEffect(() => {
      updateNodeInternals(id);
    }, [id, handleKey, updateNodeInternals]);

    return (
      <DeviceFace
        type={panel.type}
        label={panel.label}
        ip={panel.ip}
        details={panel.details}
        vms={panel.vms}
        components={panel.internal_components}
        geometry={geometry}
        status={panelStatus(panel.type, panel.details, panel.vms, panel.internal_components, panel.issue)}
        clash={panel.clash}
        cabled={lit}
        selected={selected}
      >
        <PanelHandles handles={geometry.handles} lit={lit} />
      </DeviceFace>
    );
  },
  (previous, next) => previous.id === next.id && previous.data === next.data && previous.selected === next.selected,
);

export { RackPanel };
